using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dapper;
using Roblox.Models.Avatar;
using Roblox.Services.Exceptions;
using StackExchange.Redis;

namespace Roblox.Services;

public class RerJoinedUser
{
    public long userId { get; set; }
    public string username { get; set; } = string.Empty;
    public bool isCreator { get; set; }
    public Dictionary<string, string> appearance { get; set; } = new();
}

/// <summary>
/// Website side of the RE:R game engine: place loading for game servers, single-use join tickets, player
/// appearance and the per-place saved data that scripts use (store.get / store.set / store.increment).
/// </summary>
public class RerGameService : ServiceBase, IService
{
    public const int MaxValueBytes = 64 * 1024;
    public const int MaxKeysPerPlace = 100000;
    public const int StoreCallsPerMinutePerServer = 600;

    /// <summary>The place a running game server was started for.</summary>
    public async Task<long> GetServerPlaceId(string serverId)
    {
        if (!Guid.TryParse(serverId, out _)) throw new RecordNotFoundException();
        var placeId = await db.QuerySingleOrDefaultAsync<long?>(
            "SELECT asset_id FROM asset_server WHERE id = :id::uuid", new { id = serverId });
        if (placeId == null) throw new RecordNotFoundException();
        return placeId.Value;
    }

    /// <summary>The raw bytes of a place's newest version.</summary>
    public async Task<byte[]> GetPlaceContent(long placeId)
    {
        using var assets = ServiceProvider.GetOrCreate<AssetsService>(this);
        var version = await assets.GetLatestAssetVersion(placeId);
        if (string.IsNullOrEmpty(version.contentUrl)) throw new RecordNotFoundException();
        await using var stream = await assets.GetAssetContent(version.contentUrl);
        return await RerPlace.ReadAll(stream);
    }

    /// <summary>
    /// Marks a join ticket as used. Returns false if it was used before, so a copied ticket cannot join twice.
    /// </summary>
    public async Task<bool> ConsumeTicket(string ticket)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(ticket)));
        var redis = Roblox.Cache.DistributedCache.redis.GetDatabase();
        return await redis.StringSetAsync("rer:join-ticket:" + hash, "1", TimeSpan.FromMinutes(10), When.NotExists);
    }

    /// <summary>Body colours as "#rrggbb" for each body part.</summary>
    public async Task<Dictionary<string, string>> GetAppearance(long userId)
    {
        var result = new Dictionary<string, string>();
        try
        {
            using var avatar = ServiceProvider.GetOrCreate<AvatarService>(this);
            var colors = await avatar.GetAvatarColors(userId);
            var table = AvatarMetadata.GetColors().ToDictionary(c => c.brickColorId, c => c.hexColor.ToLowerInvariant());
            string Hex(int id) => table.TryGetValue(id, out var hex) ? hex : "#a3a2a5";
            result["head"] = Hex(colors.headColorId);
            result["torso"] = Hex(colors.torsoColorId);
            result["leftArm"] = Hex(colors.leftArmColorId);
            result["rightArm"] = Hex(colors.rightArmColorId);
            result["leftLeg"] = Hex(colors.leftLegColorId);
            result["rightLeg"] = Hex(colors.rightLegColorId);
        }
        catch (Exception e)
        {
            // No avatar row yet (or a bad colour id): the client draws its default colours.
            Console.WriteLine("[info] no appearance for user {0}: {1}", userId, e.Message);
        }
        try
        {
            foreach (var (key, imageId) in await GetWornPictures(userId))
                result[key] = imageId.ToString();
        }
        catch (Exception e)
        {
            Console.WriteLine("[info] no clothing for user {0}: {1}", userId, e.Message);
        }
        try
        {
            var accessories = await GetWornAccessories(userId);
            if (accessories.Count > 0) result["accessories"] = string.Join(",", accessories);
        }
        catch (Exception e)
        {
            Console.WriteLine("[info] no accessories for user {0}: {1}", userId, e.Message);
        }
        try
        {
            // body parts as "slot:id" pairs ("head:12,torso:34"), and the gear held in the hand
            var worn = await GetWornModelItems(userId);
            var parts = worn.Where(w => RerAccessory.BodySlot(w.type) != null)
                .Select(w => RerAccessory.BodySlot(w.type) + ":" + w.id).ToList();
            if (parts.Count > 0) result["bodyParts"] = string.Join(",", parts);
            var gear = worn.FirstOrDefault(w => w.type == Models.Assets.Type.Gear);
            if (gear.id != 0)
            {
                result["gear"] = gear.id.ToString();
                result["gearName"] = gear.name.Length > 40 ? gear.name[..40] : gear.name;
            }
        }
        catch (Exception e)
        {
            Console.WriteLine("[info] no body parts or gear for user {0}: {1}", userId, e.Message);
        }
        return result;
    }

    /// <summary>
    /// The body parts and gear a user wears that staff approved: at most one of each body part (the newest item wins)
    /// and one gear. Whether each has an RE:R model is checked when it is drawn.
    /// </summary>
    public async Task<List<(long id, Models.Assets.Type type, string name)>> GetWornModelItems(long userId)
    {
        var types = RerAccessory.BodyPartTypes.Append(Models.Assets.Type.Gear).Select(t => (int)t).ToArray();
        var rows = await db.QueryAsync<(long id, int type, string name)>(
            @"SELECT a.id, a.asset_type, a.name FROM user_avatar_asset av
              INNER JOIN user_asset ua ON ua.user_id = av.user_id AND ua.asset_id = av.asset_id
              INNER JOIN asset a ON a.id = av.asset_id
              WHERE av.user_id = :user_id AND a.asset_type = ANY(:types)
                AND a.moderation_status = :approved AND NOT a.is_18_plus
              GROUP BY a.id ORDER BY a.id DESC LIMIT 20",
            new { user_id = userId, types, approved = (int)Models.Assets.ModerationStatus.ReviewApproved });
        return rows.GroupBy(r => r.type).Select(g => (g.First().id, (Models.Assets.Type)g.Key, g.First().name ?? "Gear")).ToList();
    }

    public const int MaxWornAccessories = 10;

    /// <summary>
    /// The accessories (hats and the like) a user wears that staff approved, oldest first. Whether each one has an
    /// RE:R model is checked when it is drawn; old Roblox items without one are simply left out there.
    /// </summary>
    public async Task<List<long>> GetWornAccessories(long userId)
    {
        var ids = await db.QueryAsync<long>(
            @"SELECT a.id FROM user_avatar_asset av
              INNER JOIN user_asset ua ON ua.user_id = av.user_id AND ua.asset_id = av.asset_id
              INNER JOIN asset a ON a.id = av.asset_id
              WHERE av.user_id = :user_id AND a.asset_type = ANY(:types)
                AND a.moderation_status = :approved AND NOT a.is_18_plus
              GROUP BY a.id ORDER BY a.id LIMIT :limit",
            new
            {
                user_id = userId,
                types = RerAccessory.Types.Select(t => (int)t).ToArray(),
                approved = (int)Models.Assets.ModerationStatus.ReviewApproved,
                limit = MaxWornAccessories,
            });
        return ids.ToList();
    }

    /// <summary>
    /// An approved model item's model (an accessory, body part or gear), or null (another kind of item, not approved,
    /// or no RE:R model).
    /// </summary>
    public async Task<RerAccessory.Model?> GetApprovedAccessory(long assetId)
    {
        var type = await db.QuerySingleOrDefaultAsync<int?>(
            "SELECT asset_type FROM asset WHERE id = :id AND moderation_status = :approved AND NOT is_18_plus",
            new { id = assetId, approved = (int)Models.Assets.ModerationStatus.ReviewApproved });
        if (type == null || !RerAccessory.IsModelItem((Models.Assets.Type)type.Value)) return null;
        using var assets = ServiceProvider.GetOrCreate<AssetsService>(this);
        return await assets.GetAccessoryModel(assetId);
    }

    private class WornPictureRow
    {
        public long assetId { get; set; }
        public int assetType { get; set; }
        public long imageId { get; set; }
    }

    /// <summary>
    /// The face, shirt, pants and t-shirt a user wears, as the ids of their pictures (Image assets). Only items
    /// and pictures that staff approved (and that are not 18+) are included, so games never show unchecked uploads.
    /// </summary>
    public async Task<Dictionary<string, long>> GetWornPictures(long userId)
    {
        var rows = await db.QueryAsync<WornPictureRow>(
            @"SELECT a.id AS assetId, a.asset_type AS assetType, v.content_id AS imageId
              FROM user_avatar_asset av
              INNER JOIN user_asset ua ON ua.user_id = av.user_id AND ua.asset_id = av.asset_id
              INNER JOIN asset a ON a.id = av.asset_id
              INNER JOIN LATERAL (SELECT content_id FROM asset_version WHERE asset_id = a.id ORDER BY id DESC LIMIT 1) v ON true
              INNER JOIN asset img ON img.id = v.content_id
              WHERE av.user_id = :user_id AND a.asset_type = ANY(:types)
                AND a.moderation_status = :approved AND NOT a.is_18_plus
                AND img.asset_type = :image AND img.moderation_status = :approved AND NOT img.is_18_plus",
            new
            {
                user_id = userId,
                types = new[] { (int)Models.Assets.Type.Face, (int)Models.Assets.Type.Shirt, (int)Models.Assets.Type.Pants, (int)Models.Assets.Type.TeeShirt },
                approved = (int)Models.Assets.ModerationStatus.ReviewApproved,
                image = (int)Models.Assets.Type.Image,
            });
        var result = new Dictionary<string, long>();
        foreach (var row in rows)
        {
            var key = (Models.Assets.Type)row.assetType switch
            {
                Models.Assets.Type.Face => "face",
                Models.Assets.Type.Shirt => "shirt",
                Models.Assets.Type.Pants => "pants",
                Models.Assets.Type.TeeShirt => "tshirt",
                _ => null,
            };
            if (key != null) result[key] = row.imageId;
        }
        return result;
    }

    /// <summary>
    /// Draw the avatars that have no picture yet (for example those saved while the old Roblox renderer, which this
    /// site does not run, was still used). A few at a time; returns how many were drawn.
    /// </summary>
    /// <summary>Bump when avatar pictures look different, so every avatar is drawn again once.</summary>
    public const string AvatarPictureVersion = "model-mesh-1";

    public async Task<int> RedrawMissingAvatars(int limit = 25)
    {
        var drawnWith = await db.QuerySingleOrDefaultAsync<string?>("SELECT value FROM rer_setting WHERE key = 'avatar_picture_version'");
        if (drawnWith != AvatarPictureVersion)
        {
            // Older pictures (another look): forget them, so they are drawn again below.
            await db.ExecuteAsync("UPDATE user_avatar SET thumbnail_url = NULL, headshot_thumbnail_url = NULL");
            await db.ExecuteAsync(
                "INSERT INTO rer_setting (key, value, updated_at) VALUES ('avatar_picture_version', :v, now()) ON CONFLICT (key) DO UPDATE SET value = :v, updated_at = now()",
                new { v = AvatarPictureVersion });
        }
        var users = (await db.QueryAsync<long>(
            "SELECT user_id FROM user_avatar WHERE thumbnail_url IS NULL OR headshot_thumbnail_url IS NULL ORDER BY user_id LIMIT :limit",
            new { limit })).ToList();
        var done = 0;
        foreach (var userId in users)
        {
            try
            {
                using var avatar = ServiceProvider.GetOrCreate<AvatarService>();
                await avatar.RedrawAvatar(userId, null, null, null, false, true);
                done++;
            }
            catch (Exception e)
            {
                Console.WriteLine("[warning] could not draw the avatar of user {0}: {1}", userId, e.Message);
            }
        }
        return done;
    }

    /// <summary>Draw a user's avatar as it is now: the full-body picture and the headshot (PNG bytes).</summary>
    public async Task<(byte[] thumbnail, byte[] headshot)> RenderAvatar(long userId)
    {
        var appearance = await GetAppearance(userId);
        var look = new RerRenderer.AvatarLook();
        foreach (var key in new[] { "head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg" })
            if (appearance.TryGetValue(key, out var hex)) look.colors[key] = hex;
        var pictures = new List<SixLabors.ImageSharp.Image>();
        try
        {
            async Task<SixLabors.ImageSharp.Image<SixLabors.ImageSharp.PixelFormats.Rgba32>?> Load(string key)
            {
                if (!appearance.TryGetValue(key, out var idText) || !long.TryParse(idText, out var id)) return null;
                var texture = await GetApprovedTexture(id);
                if (texture == null) return null;
                try
                {
                    var image = SixLabors.ImageSharp.Image.Load<SixLabors.ImageSharp.PixelFormats.Rgba32>(texture.Value.data);
                    pictures.Add(image);
                    return image;
                }
                catch (Exception e)
                {
                    Console.WriteLine("[info] could not read picture {0} for user {1}: {2}", id, userId, e.Message);
                    return null;
                }
            }
            look.face = await Load("face");
            look.shirt = await Load("shirt");
            look.pants = await Load("pants");
            look.tshirt = await Load("tshirt");
            if (appearance.TryGetValue("accessories", out var accessoryIds))
            {
                foreach (var idText in accessoryIds.Split(','))
                {
                    if (!long.TryParse(idText, out var id)) continue;
                    var model = await GetApprovedAccessory(id);
                    if (model != null) look.accessories.Add(model);
                }
            }
            if (appearance.TryGetValue("bodyParts", out var partList))
            {
                foreach (var pair in partList.Split(','))
                {
                    var bits = pair.Split(':');
                    if (bits.Length != 2 || !long.TryParse(bits[1], out var id)) continue;
                    var model = await GetApprovedAccessory(id);
                    if (model != null) look.bodyParts[bits[0]] = model;
                }
            }
            if (appearance.TryGetValue("gear", out var gearText) && long.TryParse(gearText, out var gearId))
                look.gear = await GetApprovedAccessory(gearId);
            return await Task.Run(() => RerRenderer.RenderAvatar(look));
        }
        finally
        {
            foreach (var p in pictures) p.Dispose();
        }
    }

    public const int MaxTextureBytes = 4 * 1024 * 1024;

    /// <summary>
    /// The bytes of an approved picture (an Image asset) for the game app to draw faces and clothing with, and its
    /// content type. Null if it is not an approved PNG or JPEG picture.
    /// </summary>
    public async Task<(byte[] data, string contentType)?> GetApprovedTexture(long imageId)
    {
        var info = await db.QuerySingleOrDefaultAsync<WornPictureRow>(
            "SELECT id AS assetId, asset_type AS assetType FROM asset WHERE id = :id AND moderation_status = :approved AND NOT is_18_plus",
            new { id = imageId, approved = (int)Models.Assets.ModerationStatus.ReviewApproved });
        if (info == null || info.assetType != (int)Models.Assets.Type.Image) return null;
        using var assets = ServiceProvider.GetOrCreate<AssetsService>(this);
        var key = await assets.GetPictureContentKey(imageId, Models.Assets.Type.Image);
        if (string.IsNullOrEmpty(key)) return null;
        await using var content = await assets.GetAssetContent(key);
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await content.ReadAsync(chunk)) > 0)
        {
            if (buffer.Length + read > MaxTextureBytes) return null;
            buffer.Write(chunk, 0, read);
        }
        var data = buffer.ToArray();
        if (data.Length > 8 && data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47)
            return (data, "image/png");
        if (data.Length > 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF)
            return (data, "image/jpeg");
        return null;
    }

    public class PlaceListEntry
    {
        public long placeId { get; set; }
        public string name { get; set; } = string.Empty;
        public DateTime updatedAt { get; set; }
    }

    /// <summary>Places the user created (newest first), for the builder's "Open" list.</summary>
    /// <summary>The main map's place id, once known (0 until then). Shown first on the games list.</summary>
    public static long MainPlaceId { get; private set; }

    /// <summary>
    /// Make sure the main map exists: a public "Baseplate" game owned by the site owner. It is made once; its id is
    /// kept in rer_setting so renaming or editing it later is fine. Does nothing while no owner is set.
    /// </summary>
    public async Task EnsureMainPlace()
    {
        var stored = await db.QuerySingleOrDefaultAsync<string?>("SELECT value FROM rer_setting WHERE key = 'main_place_id'");
        if (long.TryParse(stored, out var id))
        {
            var exists = await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM asset WHERE id = :id AND asset_type = :type",
                new { id, type = (int)Roblox.Models.Assets.Type.Place });
            if (exists != null)
            {
                MainPlaceId = id;
                return;
            }
        }
        var ownerId = Configuration.OwnerUserId;
        if (ownerId == 0) return;
        var ownerExists = await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM \"user\" WHERE id = :id", new { id = ownerId });
        if (ownerExists == null) return;

        using var assets = ServiceProvider.GetOrCreate<AssetsService>();
        using var games = ServiceProvider.GetOrCreate<GamesService>();
        var place = await assets.CreatePlace(ownerId, Roblox.Models.Assets.CreatorType.User, ownerId, "Baseplate", RerPlace.MainPlaceJson());
        await games.CreateUniverse(place.placeId);
        await db.ExecuteAsync("UPDATE asset SET description = :d WHERE id = :id",
            new { id = place.placeId, d = "The main Retro Economy: Redux map. Hang out, meet people and build." });
        await db.ExecuteAsync(
            "INSERT INTO rer_setting (key, value, updated_at) VALUES ('main_place_id', :v, now()) ON CONFLICT (key) DO UPDATE SET value = :v, updated_at = now()",
            new { v = place.placeId.ToString() });
        MainPlaceId = place.placeId;
        Roblox.Logging.Writer.Info(Roblox.Logging.LogGroup.AssetValidation, "made the main map, place {0}", place.placeId);
    }

    public async Task<IEnumerable<PlaceListEntry>> GetUserPlaces(long userId)
    {
        return await db.QueryAsync<PlaceListEntry>(
            "SELECT id AS placeId, name, updated_at AS updatedAt FROM asset WHERE creator_id = :user_id AND creator_type = :creator_type AND asset_type = :asset_type ORDER BY updated_at DESC LIMIT 200",
            new { user_id = userId, creator_type = (int)Roblox.Models.Assets.CreatorType.User, asset_type = (int)Roblox.Models.Assets.Type.Place });
    }

    // ----- saved data -----

    public static void ValidateKey(string? key)
    {
        if (string.IsNullOrEmpty(key) || key.Length > 100 || key.Any(c => !(char.IsLetterOrDigit(c) || c is ' ' or '_' or '.' or ':' or '-')))
            throw new ArgumentException("store keys are 1-100 letters, digits, spaces, _ . : or -");
    }

    /// <summary>Counts a saved data call for this server; throws when a server makes too many.</summary>
    public async Task CheckStoreRate(string serverId)
    {
        var redis = Roblox.Cache.DistributedCache.redis.GetDatabase();
        var key = "rer:store-rate:" + serverId + ":" + DateTime.UtcNow.ToString("yyyyMMddHHmm");
        var count = await redis.StringIncrementAsync(key);
        if (count == 1) await redis.KeyExpireAsync(key, TimeSpan.FromMinutes(2));
        if (count > StoreCallsPerMinutePerServer)
            throw new ArgumentException("too many saved data calls this minute (limit " + StoreCallsPerMinutePerServer + ")");
    }

    /// <summary>The stored JSON text, or null.</summary>
    public async Task<string?> StoreGet(long placeId, string key)
    {
        ValidateKey(key);
        return await db.QuerySingleOrDefaultAsync<string?>(
            "SELECT value FROM rer_place_data WHERE place_id = :place_id AND key = :key", new { place_id = placeId, key });
    }

    public async Task StoreSet(long placeId, string key, string json)
    {
        ValidateKey(key);
        if (Encoding.UTF8.GetByteCount(json) > MaxValueBytes) throw new ArgumentException("store value is too large (limit 64 KB)");
        using (JsonDocument.Parse(json)) { } // must be JSON
        var exists = await db.QuerySingleOrDefaultAsync<int?>(
            "SELECT 1 FROM rer_place_data WHERE place_id = :place_id AND key = :key", new { place_id = placeId, key });
        if (exists == null)
        {
            var count = await db.QuerySingleAsync<long>("SELECT count(*) FROM rer_place_data WHERE place_id = :place_id", new { place_id = placeId });
            if (count >= MaxKeysPerPlace) throw new ArgumentException("this place has too many saved keys (limit " + MaxKeysPerPlace + ")");
        }
        await db.ExecuteAsync(
            "INSERT INTO rer_place_data (place_id, key, value, updated_at) VALUES (:place_id, :key, :value, now()) " +
            "ON CONFLICT (place_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
            new { place_id = placeId, key, value = json });
    }

    /// <summary>Adds to a number atomically (a missing or non-number value counts as 0). Returns the new number.</summary>
    public async Task<double> StoreIncrement(long placeId, string key, double by)
    {
        ValidateKey(key);
        if (double.IsNaN(by) || double.IsInfinity(by)) throw new ArgumentException("increment must be a finite number");
        return await InTransaction(async _ =>
        {
            var current = await db.QuerySingleOrDefaultAsync<string?>(
                "SELECT value FROM rer_place_data WHERE place_id = :place_id AND key = :key FOR UPDATE", new { place_id = placeId, key });
            double value = 0;
            if (current != null)
            {
                using var doc = JsonDocument.Parse(current);
                if (doc.RootElement.ValueKind == JsonValueKind.Number) value = doc.RootElement.GetDouble();
            }
            value += by;
            await StoreSet(placeId, key, JsonSerializer.Serialize(value));
            return value;
        });
    }

    public bool IsThreadSafe() => false;
    public bool IsReusable() => false;
}
