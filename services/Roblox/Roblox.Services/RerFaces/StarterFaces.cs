using System.Text.Json;
using Dapper;
using Roblox.Models.Assets;
using Type = Roblox.Models.Assets.Type;

namespace Roblox.Services;

/// <summary>
/// The RE:R starter faces (the pictures in RerFaces, listed with names and prices in RerFaces/faces.json). Each face is
/// put in the catalog once, made by and sold by the site owner; rer_setting remembers which faces were added, so an
/// owner can still change a face's price, stock or sale state on the site afterwards and it stays that way.
/// </summary>
public class StarterFacesService : ServiceBase, IService
{
    private class FaceEntry
    {
        public string name { get; set; } = "";
        public string file { get; set; } = "";
        public string description { get; set; } = "";
        public int? price { get; set; }
        public int? priceTickets { get; set; }
        public int? maxCopies { get; set; }
    }

    private static MemoryStream LoadResource(string name)
    {
        using var stream = typeof(StarterFacesService).Assembly.GetManifestResourceStream("RerFaces/" + name)
                           ?? throw new InvalidOperationException(name + " is not built into Roblox.Services");
        var mem = new MemoryStream();
        stream.CopyTo(mem);
        mem.Position = 0;
        return mem;
    }

    /// <summary>Adds the starter faces that are not in the catalog yet. Returns how many were added.</summary>
    public async Task<int> EnsureStarterFaces()
    {
        var ownerId = Configuration.OwnerUserId;
        if (ownerId == 0) return 0;
        var ownerExists = await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM \"user\" WHERE id = :id", new { id = ownerId });
        if (ownerExists == null) return 0;

        List<FaceEntry> faces;
        using (var json = LoadResource("faces.json"))
            faces = JsonSerializer.Deserialize<List<FaceEntry>>(json) ?? new List<FaceEntry>();

        // Faces recorded as added whose catalog row is missing (the first version could lose a few, see below) are
        // added again, once; after that a face the owner deleted on purpose stays deleted.
        var repaired = await db.QuerySingleOrDefaultAsync<string?>("SELECT value FROM rer_setting WHERE key = 'starter_faces_checked'") != null;
        var made = 0;
        var failed = 0;
        using var assets = ServiceProvider.GetOrCreate<AssetsService>();
        foreach (var face in faces)
        {
            var key = "starter_face:" + face.file;
            var done = await db.QuerySingleOrDefaultAsync<string?>("SELECT value FROM rer_setting WHERE key = :key", new { key });
            if (done != null && (repaired || (long.TryParse(done, out var doneId) &&
                    await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM asset WHERE id = :id", new { id = doneId }) != null)))
                continue;

            using var png = LoadResource(face.file + ".png");
            var picture = await assets.ValidateClothing(png, Type.Face);
            if (picture == null)
            {
                Console.WriteLine($"[warning] starter face {face.file} is not a usable picture");
                failed++;
                continue;
            }
            // the picture, then the face item that points at it (the same as a face a player uploads)
            png.Position = 0;
            // No background thumbnails (the last CreateAsset argument): a thumbnail drawn in the background shares this
            // service's database connection with the next face and could take that face's transaction down with it.
            var image = await assets.CreateAsset(face.file + ".png", "Face Image", ownerId, CreatorType.User, ownerId, png,
                Type.Image, Genre.All, ModerationStatus.ReviewApproved, null, null, 0, true);
            png.Position = 0;
            await assets.InsertOrUpdateAssetVersionMetadataImage(image.assetVersionId, (int)png.Length, picture.width,
                picture.height, picture.imageFormat, await assets.GenerateImageHash(png));
            var item = await assets.CreateAsset(face.name, face.description, ownerId, CreatorType.User, ownerId, null,
                Type.Face, Genre.All, ModerationStatus.ReviewApproved, null, null, 0, true, image.assetId);
            await assets.SetItemPrice(item.assetId, face.price, face.priceTickets);
            var limited = face.maxCopies != null;
            await assets.UpdateAssetMarketInfo(item.assetId, true, limited, limited, face.maxCopies, null);
            await assets.RenderAssetAsync(image.assetId, Type.Image);
            await assets.RenderAssetAsync(item.assetId, Type.Face);
            if (await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM asset WHERE id = :id", new { id = item.assetId }) == null)
            {
                Console.WriteLine($"[warning] starter face {face.file} was not saved; trying again later");
                failed++;
                continue;
            }

            await db.ExecuteAsync(
                "INSERT INTO rer_setting (key, value, updated_at) VALUES (:key, :v, now()) ON CONFLICT (key) DO UPDATE SET value = :v, updated_at = now()",
                new { key, v = item.assetId.ToString() });
            made++;
        }
        if (!repaired && failed == 0)
            await db.ExecuteAsync("INSERT INTO rer_setting (key, value, updated_at) VALUES ('starter_faces_checked', '1', now()) ON CONFLICT (key) DO NOTHING");
        if (made > 0)
            Roblox.Logging.Writer.Info(Roblox.Logging.LogGroup.AssetValidation, "added {0} starter faces to the catalog", made);
        return made;
    }

    public bool IsThreadSafe() => false;
    public bool IsReusable() => false;
}
