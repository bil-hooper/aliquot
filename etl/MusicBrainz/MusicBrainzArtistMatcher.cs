using System.Globalization;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using Aliquot.Etl.Http;
using Microsoft.Data.Sqlite;

namespace Aliquot.Etl.MusicBrainz;

public sealed record MatchRunSummary(
    int Searched,
    int WithAnyResult,
    int ExactNameHits,
    int ExactHitsWithMembers,
    IReadOnlyList<string> Lines);

/// <summary>
/// Looks each covering artist up on MusicBrainz and records candidates for review.
/// Never sets artist.musicbrainz_id itself (Risk R3: a false merge is unrecoverable
/// in a way a false split isn't). All requests go through CachedHttpClient, so
/// re-runs are free and the 1 req/sec limit is honored (§4).
/// </summary>
public static class MusicBrainzArtistMatcher
{
    private const int StrongScoreFloor = 90;

    public static async Task<MatchRunSummary> RunAsync(
        SqliteConnection db, CachedHttpClient client, int limit, int stride, CancellationToken ct = default)
    {
        var pending = new List<(string Id, string Name)>();
        using (var cmd = db.CreateCommand())
        {
            // Spread sample: stride through rowids so a small limit still covers the whole
            // alphabet instead of just the first few names.
            cmd.CommandText = """
                SELECT a.id, a.name FROM artist a
                WHERE a.role IN ('covering', 'both')
                  AND NOT EXISTS (SELECT 1 FROM musicbrainz_artist_search s WHERE s.artist_id = a.id)
                ORDER BY (a.rowid % $stride), a.rowid
                LIMIT $limit
                """;
            cmd.Parameters.AddWithValue("$stride", Math.Max(1, stride));
            cmd.Parameters.AddWithValue("$limit", limit);
            using var reader = cmd.ExecuteReader();
            while (reader.Read()) pending.Add((reader.GetString(0), reader.GetString(1)));
        }

        int searched = 0, withResult = 0, exactHits = 0, exactWithMembers = 0;
        var lines = new List<string>();

        foreach (var (artistId, name) in pending)
        {
            ct.ThrowIfCancellationRequested();
            string searchBody;
            try
            {
                var query = "artist:\"" + name.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
                var url = "https://musicbrainz.org/ws/2/artist/?query=" + Uri.EscapeDataString(query) + "&fmt=json&limit=5";
                searchBody = await client.GetStringAsync(url, ct);
            }
            catch (HttpRequestException ex)
            {
                lines.Add($"  ! {name}: request failed ({ex.StatusCode?.ToString() ?? ex.Message}), will retry next run");
                continue;
            }

            using var doc = JsonDocument.Parse(searchBody);
            var results = doc.RootElement.TryGetProperty("artists", out var arr) ? arr.EnumerateArray().ToList() : [];
            searched++;
            if (results.Count > 0) withResult++;

            var normalizedName = Normalize(name);
            string? bestExactMbid = null;
            int bestExactScore = 0;

            using var tx = db.BeginTransaction();
            foreach (var r in results)
            {
                var mbid = r.GetProperty("id").GetString()!;
                var mbName = r.GetProperty("name").GetString() ?? "";
                var score = r.TryGetProperty("score", out var sc) ? sc.GetInt32() : 0;
                var exact = Normalize(mbName) == normalizedName;
                if (exact && score >= StrongScoreFloor && score > bestExactScore)
                {
                    bestExactMbid = mbid;
                    bestExactScore = score;
                }

                using var ins = db.CreateCommand();
                ins.Transaction = tx;
                ins.CommandText = """
                    INSERT INTO musicbrainz_artist_candidate
                        (artist_id, mbid, mb_name, mb_type, disambiguation, country, score, name_match)
                    VALUES ($a, $mbid, $n, $t, $d, $c, $s, $m)
                    ON CONFLICT(artist_id, mbid) DO UPDATE SET score = excluded.score, name_match = excluded.name_match
                    """;
                ins.Parameters.AddWithValue("$a", artistId);
                ins.Parameters.AddWithValue("$mbid", mbid);
                ins.Parameters.AddWithValue("$n", mbName);
                ins.Parameters.AddWithValue("$t", (object?)Str(r, "type") ?? DBNull.Value);
                ins.Parameters.AddWithValue("$d", (object?)Str(r, "disambiguation") ?? DBNull.Value);
                ins.Parameters.AddWithValue("$c", (object?)Str(r, "country") ?? DBNull.Value);
                ins.Parameters.AddWithValue("$s", score);
                ins.Parameters.AddWithValue("$m", exact ? "exact" : "other");
                ins.ExecuteNonQuery();
            }

            using (var mark = db.CreateCommand())
            {
                mark.Transaction = tx;
                mark.CommandText = "INSERT OR REPLACE INTO musicbrainz_artist_search (artist_id, result_count) VALUES ($a, $n)";
                mark.Parameters.AddWithValue("$a", artistId);
                mark.Parameters.AddWithValue("$n", results.Count);
                mark.ExecuteNonQuery();
            }
            tx.Commit();

            if (bestExactMbid is null)
            {
                lines.Add(results.Count == 0
                    ? $"  - {name}: no MusicBrainz results"
                    : $"  ? {name}: {results.Count} result(s), none an exact-name strong match (top: \"{results[0].GetProperty("name").GetString()}\" score {results[0].GetProperty("score").GetInt32()})");
                continue;
            }

            exactHits++;
            int? members = null;
            try
            {
                var relBody = await client.GetStringAsync(
                    $"https://musicbrainz.org/ws/2/artist/{bestExactMbid}?inc=artist-rels&fmt=json", ct);
                using var relDoc = JsonDocument.Parse(relBody);
                members = 0;
                if (relDoc.RootElement.TryGetProperty("relations", out var rels))
                    foreach (var rel in rels.EnumerateArray())
                        if (Str(rel, "type") == "member of band" && Str(rel, "direction") == "backward")
                            members++;
            }
            catch (HttpRequestException ex)
            {
                lines.Add($"  ! {name}: relation lookup failed ({ex.StatusCode?.ToString() ?? ex.Message})");
            }

            if (members is > 0) exactWithMembers++;
            using (var upd = db.CreateCommand())
            {
                upd.CommandText = "UPDATE musicbrainz_artist_candidate SET member_rel_count = $m WHERE artist_id = $a AND mbid = $id";
                upd.Parameters.AddWithValue("$m", members is null ? DBNull.Value : members);
                upd.Parameters.AddWithValue("$a", artistId);
                upd.Parameters.AddWithValue("$id", bestExactMbid);
                upd.ExecuteNonQuery();
            }
            lines.Add($"  + {name}: exact match score {bestExactScore}, {(members?.ToString() ?? "?")} listed member(s)");
        }

        return new MatchRunSummary(searched, withResult, exactHits, exactWithMembers, lines);
    }

    private static string? Str(JsonElement e, string prop) =>
        e.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    // Case, diacritics, "&"/"and", punctuation, and a leading "the" shouldn't count as a different name.
    private static string Normalize(string s)
    {
        var decomposed = s.Replace("&", " and ").Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var ch in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark) continue;
            if (char.IsLetterOrDigit(ch)) sb.Append(char.ToLowerInvariant(ch));
        }
        var result = sb.ToString();
        return result.StartsWith("the") && result.Length > 3 ? result[3..] : result;
    }
}
