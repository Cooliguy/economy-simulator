using System.Text.Json;
using Dapper;
using Roblox.Models.Assets;
using Type = Roblox.Models.Assets.Type;

namespace Roblox.Services;

/// <summary>
/// The RE:R starter items for every avatar tab: clothing pictures, 3D accessories, body parts and gear (.glb), and
/// packages made of those. They are built into Roblox.Services from the RerItems folder: each RerItems/*.json file
/// lists items (type, file, name, description, price in Rebux or tix, and copies for limited items); the tools
/// folder has the scripts that made them. Each item is put in the catalog once, made by and sold by the site owner;
/// rer_setting remembers which items were added, so later changes on the site stay.
/// </summary>
public class StarterItemsService : ServiceBase, IService
{
    private class ItemEntry
    {
        public string type { get; set; } = "";
        public string file { get; set; } = "";
        public string name { get; set; } = "";
        public string description { get; set; } = "";
        public int? price { get; set; }
        public int? priceTickets { get; set; }
        public int? maxCopies { get; set; }
        /// <summary>Packages: the files of the starter items inside.</summary>
        public List<string>? items { get; set; }
    }

    private static readonly Type[] PictureTypes = { Type.Shirt, Type.Pants, Type.TeeShirt };

    private static MemoryStream LoadResource(string name)
    {
        using var stream = typeof(StarterItemsService).Assembly.GetManifestResourceStream("RerItems/" + name)
                           ?? throw new InvalidOperationException(name + " is not built into Roblox.Services");
        var mem = new MemoryStream();
        stream.CopyTo(mem);
        mem.Position = 0;
        return mem;
    }

    private static List<ItemEntry> LoadLists()
    {
        var result = new List<ItemEntry>();
        var names = typeof(StarterItemsService).Assembly.GetManifestResourceNames()
            .Where(n => n.StartsWith("RerItems/") && n.EndsWith(".json")).OrderBy(n => n);
        foreach (var name in names)
        {
            using var json = LoadResource(name.Substring("RerItems/".Length));
            result.AddRange(JsonSerializer.Deserialize<List<ItemEntry>>(json) ?? new List<ItemEntry>());
        }
        // packages last, so the items inside them exist first
        return result.OrderBy(e => e.type == nameof(Type.Package) ? 1 : 0).ToList();
    }

    private async Task<long?> AddedAs(string file)
    {
        var v = await db.QuerySingleOrDefaultAsync<string?>("SELECT value FROM rer_setting WHERE key = :key", new { key = "starter_item:" + file });
        return long.TryParse(v, out var id) ? id : null;
    }

    /// <summary>Adds the starter items that are not in the catalog yet. Returns how many were added.</summary>
    public async Task<int> EnsureStarterItems()
    {
        var ownerId = Configuration.OwnerUserId;
        if (ownerId == 0) return 0;
        var ownerExists = await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM \"user\" WHERE id = :id", new { id = ownerId });
        if (ownerExists == null) return 0;

        var made = 0;
        using var assets = ServiceProvider.GetOrCreate<AssetsService>();
        foreach (var entry in LoadLists())
        {
            if (await AddedAs(entry.file) != null) continue;
            if (!Enum.TryParse<Type>(entry.type, out var type))
            {
                Roblox.Logging.Writer.Info(Roblox.Logging.LogGroup.AssetValidation, "starter item {0} has an unknown type {1}", entry.file, entry.type);
                continue;
            }
            try
            {
                var assetId = await Create(assets, ownerId, entry, type);
                if (assetId == null) continue;
                await db.ExecuteAsync(
                    "INSERT INTO rer_setting (key, value, updated_at) VALUES (:key, :v, now()) ON CONFLICT (key) DO UPDATE SET value = :v, updated_at = now()",
                    new { key = "starter_item:" + entry.file, v = assetId.Value.ToString() });
                made++;
            }
            catch (Exception e)
            {
                Roblox.Logging.Writer.Info(Roblox.Logging.LogGroup.AssetValidation, "starter item {0} could not be added: {1}", entry.file, e.Message);
            }
        }
        if (made > 0)
            Roblox.Logging.Writer.Info(Roblox.Logging.LogGroup.AssetValidation, "added {0} starter items to the catalog", made);
        return made;
    }

    private async Task<long?> Create(AssetsService assets, long ownerId, ItemEntry entry, Type type)
    {
        Dto.Assets.CreateResponse item;
        if (PictureTypes.Contains(type))
        {
            // a picture item: the picture is an Image asset and the item points at it (like a player's upload)
            using var png = LoadResource(entry.file + ".png");
            var picture = await assets.ValidateClothing(png, type);
            if (picture == null)
            {
                Roblox.Logging.Writer.Info(Roblox.Logging.LogGroup.AssetValidation, "starter item {0} is not a usable picture", entry.file);
                return null;
            }
            png.Position = 0;
            var image = await assets.CreateAsset(entry.file + ".png", type + " Image", ownerId, CreatorType.User, ownerId, png,
                Type.Image, Genre.All, ModerationStatus.ReviewApproved);
            png.Position = 0;
            await assets.InsertOrUpdateAssetVersionMetadataImage(image.assetVersionId, (int)png.Length, picture.width,
                picture.height, picture.imageFormat, await assets.GenerateImageHash(png));
            await assets.RenderAssetAsync(image.assetId, Type.Image);
            item = await assets.CreateAsset(entry.name, entry.description, ownerId, CreatorType.User, ownerId, null,
                type, Genre.All, ModerationStatus.ReviewApproved, null, null, 0, false, image.assetId);
        }
        else if (type == Type.Package)
        {
            var inside = new List<long>();
            foreach (var file in entry.items ?? new List<string>())
            {
                var id = await AddedAs(file);
                if (id == null) return null; // an item inside is missing: try again next time
                inside.Add(id.Value);
            }
            item = await assets.CreateAsset(entry.name, entry.description, ownerId, CreatorType.User, ownerId, null,
                type, Genre.All, ModerationStatus.ReviewApproved, null, null, 0, true);
            foreach (var id in inside)
                await assets.InsertPackageAsset(item.assetId, id);
            assets.RenderAsset(item.assetId, type);
        }
        else
        {
            // a 3D item (.glb): accessories, body parts and gear
            using var glb = LoadResource(entry.file + ".glb");
            if (!await assets.ValidateAssetFile(glb, type))
            {
                Roblox.Logging.Writer.Info(Roblox.Logging.LogGroup.AssetValidation, "starter item {0} is not a usable model", entry.file);
                return null;
            }
            glb.Position = 0;
            item = await assets.CreateAsset(entry.name, entry.description, ownerId, CreatorType.User, ownerId, glb,
                type, Genre.All, ModerationStatus.ReviewApproved);
        }
        await assets.SetItemPrice(item.assetId, entry.price, entry.priceTickets);
        var limited = entry.maxCopies != null;
        await assets.UpdateAssetMarketInfo(item.assetId, true, limited, limited, entry.maxCopies, null);
        return item.assetId;
    }

    public bool IsThreadSafe() => false;
    public bool IsReusable() => false;
}
