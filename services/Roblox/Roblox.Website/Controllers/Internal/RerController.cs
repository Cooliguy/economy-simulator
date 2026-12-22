using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using Roblox.Dto.Moderation;
using Roblox.Libraries.Security;
using Roblox.Logging;
using Roblox.Models.Assets;
using Roblox.Models.GameServer;
using Roblox.Models.Users;
using Roblox.Services;
using Roblox.Services.Exceptions;
using MVC = Microsoft.AspNetCore.Mvc;
using Type = Roblox.Models.Assets.Type;

namespace Roblox.Website.Controllers;

public class RerServerRequest
{
    public string authorization { get; set; } = string.Empty;
    public string serverId { get; set; } = string.Empty;
}

public class RerValidateJoinRequest : RerServerRequest
{
    public string ticket { get; set; } = string.Empty;
}

public class RerUserTextRequest : RerServerRequest
{
    public long userId { get; set; }
    public string text { get; set; } = string.Empty;
}

public class RerFlagRequest : RerServerRequest
{
    public long userId { get; set; }
    public string reason { get; set; } = string.Empty;
}

public class RerStoreRequest : RerServerRequest
{
    public string key { get; set; } = string.Empty;
    /// <summary>For set: the value as JSON text.</summary>
    public string? value { get; set; }
    /// <summary>For increment.</summary>
    public double by { get; set; } = 1;
}

public class RerJoinRequest
{
    public string ticket { get; set; } = string.Empty;
}

/// <summary>
/// The RE:R game engine's website endpoints.
///  /gs/v2/*  called by game servers (services/rer-game-server), authorized by GameServerAuthorization.
///  /rer/v1/* called by the website's Play button and by the RE:R game app.
/// </summary>
[MVC.ApiController]
[MVC.Route("/")]
public class RerController : ControllerBase
{
    private void CheckServerAuth(string auth)
    {
        if (!SecretComparer.SafeEquals(auth ?? string.Empty, Configuration.GameServerAuthorization))
            throw new RobloxException(403, 0, "Forbidden");
    }

    private static RobloxException Bad(string message) => new(400, 0, message);

    // ------------------------------------------------------------------ game server calls

    [MVC.HttpPost("/gs/v2/place")]
    public async Task<dynamic> GetPlaceForServer([Required, MVC.FromBody] RerServerRequest request)
    {
        CheckServerAuth(request.authorization);
        long placeId;
        try
        {
            placeId = await services.rerGame.GetServerPlaceId(request.serverId);
        }
        catch (RecordNotFoundException)
        {
            throw new RobloxException(404, 0, "Unknown server");
        }
        var info = await services.assets.GetAssetCatalogInfo(placeId);
        if (info.assetType != Type.Place) throw Bad("Asset is not a place");
        var content = await services.rerGame.GetPlaceContent(placeId);
        var problem = RerPlace.Check(content);
        if (problem != null) throw Bad("This place cannot be played: " + problem);
        return new
        {
            placeId,
            name = info.name,
            maxPlayers = await services.games.GetMaxPlayerCount(placeId),
            place = JsonSerializer.Deserialize<JsonElement>(content),
        };
    }

    [MVC.HttpPost("/gs/v2/validate-join")]
    public async Task<RerJoinedUser> ValidateJoin([Required, MVC.FromBody] RerValidateJoinRequest request)
    {
        CheckServerAuth(request.authorization);
        Roblox.Dto.Games.GameServerJwt ticket;
        try
        {
            ticket = services.gameServer.DecodeTicket(request.ticket, null);
        }
        catch (Exception)
        {
            throw new RobloxException(403, 0, "Invalid or expired ticket");
        }
        long serverPlaceId;
        try
        {
            serverPlaceId = await services.rerGame.GetServerPlaceId(request.serverId);
        }
        catch (RecordNotFoundException)
        {
            throw new RobloxException(404, 0, "Unknown server");
        }
        if (serverPlaceId != ticket.placeId) throw new RobloxException(403, 0, "Ticket is for another place");

        var user = await services.users.GetUserById(ticket.userId);
        if (user.accountStatus != AccountStatus.Ok && user.accountStatus != AccountStatus.MustValidateEmail)
            throw new RobloxException(403, 0, "This account cannot play right now");
        if (!await services.rerGame.ConsumeTicket(request.ticket))
            throw new RobloxException(403, 0, "Ticket was already used");

        return new RerJoinedUser
        {
            userId = user.userId,
            username = user.username,
            isCreator = await services.assets.CanUserModifyItem(serverPlaceId, user.userId),
            appearance = await services.rerGame.GetAppearance(user.userId),
        };
    }

    [MVC.HttpPost("/gs/v2/filter")]
    public async Task<dynamic> FilterText([Required, MVC.FromBody] RerUserTextRequest request)
    {
        CheckServerAuth(request.authorization);
        var text = request.text ?? string.Empty;
        if (text.Length > 1000) text = text[..1000];
        try
        {
            // userId 0 = text from a place's script: censor, but there is nobody to flag
            var shown = request.userId > 0
                ? await services.moderation.FilterChat(text, request.userId)
                : services.moderation.Censor(text);
            return new { text = shown, blocked = false };
        }
        catch (TextFilteredException)
        {
            return new { text = (string?)null, blocked = true };
        }
    }

    [MVC.HttpPost("/gs/v2/flag")]
    public async Task FlagPlayer([Required, MVC.FromBody] RerFlagRequest request)
    {
        CheckServerAuth(request.authorization);
        if (request.userId <= 0) throw Bad("Bad userId");
        var details = (request.reason ?? string.Empty) + " (server " + request.serverId + ")";
        // never bans: a moderator looks at the flag and decides
        await services.moderation.FlagOnce(request.userId, ModerationFlagSource.AntiCheat, "In-game movement check failed",
            details, TimeSpan.FromHours(1));
    }

    private async Task<long> StorePlace(RerStoreRequest request)
    {
        CheckServerAuth(request.authorization);
        try
        {
            var placeId = await services.rerGame.GetServerPlaceId(request.serverId);
            await services.rerGame.CheckStoreRate(request.serverId);
            RerGameService.ValidateKey(request.key);
            return placeId;
        }
        catch (RecordNotFoundException)
        {
            throw new RobloxException(404, 0, "Unknown server");
        }
        catch (ArgumentException e)
        {
            throw Bad(e.Message);
        }
    }

    [MVC.HttpPost("/gs/v2/store/get")]
    public async Task<dynamic> StoreGet([Required, MVC.FromBody] RerStoreRequest request)
    {
        var placeId = await StorePlace(request);
        var json = await services.rerGame.StoreGet(placeId, request.key);
        return new { value = json == null ? (JsonElement?)null : JsonSerializer.Deserialize<JsonElement>(json) };
    }

    [MVC.HttpPost("/gs/v2/store/set")]
    public async Task<dynamic> StoreSet([Required, MVC.FromBody] RerStoreRequest request)
    {
        var placeId = await StorePlace(request);
        try
        {
            await services.rerGame.StoreSet(placeId, request.key, request.value ?? "null");
        }
        catch (Exception e) when (e is ArgumentException or JsonException)
        {
            throw Bad(e.Message);
        }
        return new { ok = true };
    }

    [MVC.HttpPost("/gs/v2/store/increment")]
    public async Task<dynamic> StoreIncrement([Required, MVC.FromBody] RerStoreRequest request)
    {
        var placeId = await StorePlace(request);
        try
        {
            return new { value = await services.rerGame.StoreIncrement(placeId, request.key, request.by) };
        }
        catch (ArgumentException e)
        {
            throw Bad(e.Message);
        }
    }

    // ------------------------------------------------------------------ Play button and game app

    /// <summary>
    /// The Play button: makes a one-time join ticket and the rer-player:// (or rbxrer://, see
    /// Configuration.RerAppProtocol) link that opens the RE:R desktop app.
    /// </summary>
    [MVC.HttpGet("/rer/v1/launch")]
    public async Task<dynamic> Launch(long placeId)
    {
        var session = safeUserSession;
        await services.cooldown.CooldownCheck("Rer:Launch:" + session.userId, TimeSpan.FromSeconds(2));
        var info = await services.assets.GetAssetCatalogInfo(placeId);
        if (info.assetType != Type.Place) throw Bad("That is not a game");
        if (info.moderationStatus == ModerationStatus.Declined) throw Bad("This game is not available");
        var ticket = services.gameServer.CreateTicket(session.userId, placeId, GetIP());
        var site = (Configuration.BaseUrl ?? string.Empty).TrimEnd('/');
        var url = Configuration.RerAppProtocol + "://join/?placeId=" + placeId +
                  "&ticket=" + Uri.EscapeDataString(ticket) +
                  "&site=" + Uri.EscapeDataString(site);
        return new
        {
            url,
            downloadUrl = string.IsNullOrWhiteSpace(Configuration.RerClientDownloadUrl) ? null : Configuration.RerClientDownloadUrl,
        };
    }

    /// <summary>
    /// The game app trades the ticket for a game server address. The ticket stays valid (the game server uses it
    /// once, when the player connects), so the app may call this again while servers are starting.
    /// </summary>
    [MVC.HttpPost("/rer/v1/join")]
    public async Task<dynamic> Join([Required, MVC.FromBody] RerJoinRequest request)
    {
        Roblox.Dto.Games.GameServerJwt ticket;
        try
        {
            // No IP check here: the app and the browser on the same computer often reach the site from different
            // addresses (IPv4 vs IPv6, a browser VPN or "secure network"), which made every join fail. The ticket
            // is still tied to the account, lasts five minutes, and the game server accepts it only once.
            ticket = services.gameServer.DecodeTicket(request.ticket, null);
        }
        catch (Exception)
        {
            return new { status = "error", message = "This join link has expired. Press Play on the website again." };
        }
        var user = await services.users.GetUserById(ticket.userId);
        if (user.accountStatus != AccountStatus.Ok && user.accountStatus != AccountStatus.MustValidateEmail)
            return new { status = "error", message = "This account cannot play right now." };
        try
        {
            var result = await services.gameServer.GetServerForPlace(ticket.placeId);
            if (result.status != JoinStatus.Joining || result.job == null)
                return new { status = "waiting", message = "Starting a server..." };
            var job = services.gameServer.DecodeGameServerTicket(result.job);
            return new
            {
                status = "joining",
                placeId = ticket.placeId,
                address = GameAddress(job.domain),
            };
        }
        catch (Exception e)
        {
            Writer.Info(LogGroup.GameServerJoin, "rer join failed for place {0}: {1}", ticket.placeId, e.Message);
            return new { status = "error", message = "No game servers are available right now. Try again in a minute." };
        }
    }

    /// <summary>
    /// Where the game app connects: through this website's relay (the default), or straight to the game server.
    /// job.domain is "host:port" of the game server.
    /// </summary>
    private static string GameAddress(string jobDomain)
    {
        if (Configuration.RerGameConnectionDirect)
            return Configuration.RerGameSocketScheme + "://" + jobDomain;
        var port = jobDomain[(jobDomain.LastIndexOf(':') + 1)..];
        var site = new Uri(Configuration.BaseUrl);
        var scheme = site.Scheme == "https" ? "wss" : "ws";
        return scheme + "://" + site.Authority + Roblox.Website.Middleware.RerGameRelay.PathPrefix + "/" + port;
    }

    [MVC.HttpGet("/rer/v1/me")]
    public dynamic Me()
    {
        var session = safeUserSession;
        return new { userId = session.userId, username = session.username };
    }

    [MVC.HttpGet("/rer/v1/my-places")]
    public async Task<dynamic> MyPlaces()
    {
        return new { data = await services.rerGame.GetUserPlaces(safeUserSession.userId) };
    }

    /// <summary>How many places one player may own; staff can still make more from the admin panel.</summary>
    public const int MaxPlacesPerUser = 10;

    /// <summary>Make a new game (a baseplate) for the signed-in player: the "Create New Game" button.</summary>
    [MVC.HttpPost("/rer/v1/places/create")]
    public async Task<dynamic> CreatePlace()
    {
        var session = safeUserSession;
        await services.cooldown.CooldownCheck("Rer:CreatePlace:" + session.userId, TimeSpan.FromSeconds(30));
        var owned = (await services.rerGame.GetUserPlaces(session.userId)).Count();
        if (owned >= MaxPlacesPerUser)
            throw Bad("You can have up to " + MaxPlacesPerUser + " games. Ask staff if you need more.");
        var asset = await services.assets.CreatePlace(session.userId, CreatorType.User, session.userId, session.username + "'s Place");
        var universe = await services.games.CreateUniverse(asset.placeId);
        Writer.Info(LogGroup.AssetValidation, "user {0} created place {1}", session.userId, asset.placeId);
        return new { asset.placeId, universe.universeId };
    }

    private async Task CheckCanEdit(long placeId)
    {
        var info = await services.assets.GetAssetCatalogInfo(placeId);
        if (info.assetType != Type.Place || !await services.assets.CanUserModifyItem(placeId, safeUserSession.userId))
            throw new RobloxException(403, 0, "You cannot edit this place");
    }

    /// <summary>
    /// An approved picture used by a face or clothing item, for the game app to draw on characters. Only Image
    /// assets that staff approved are served; anything else is a 404.
    /// </summary>
    [MVC.HttpGet("/rer/v1/textures/{imageId:long}")]
    public async Task<MVC.IActionResult> GetTexture(long imageId)
    {
        var texture = await services.rerGame.GetApprovedTexture(imageId);
        if (texture == null) return NotFound();
        Response.Headers.Add("cache-control", "public, max-age=3600");
        return File(texture.Value.data, texture.Value.contentType);
    }

    /// <summary>
    /// An approved accessory's 3D model for the game app to put on characters: plain lists in character space
    /// (see RerAccessory), pictures inside. Anything else is a 404.
    /// </summary>
    [MVC.HttpGet("/rer/v1/accessories/{assetId:long}")]
    public async Task<MVC.IActionResult> GetAccessory(long assetId)
    {
        var model = await services.rerGame.GetApprovedAccessory(assetId);
        if (model == null) return NotFound();
        Response.Headers.Add("cache-control", "public, max-age=3600");
        return File(RerAccessory.ToGameJson(model), "application/json");
    }

    private static readonly Lazy<byte[]> AccessoryTemplate = new(RerRenderer.AccessoryTemplateGlb);

    /// <summary>The character as a .glb file, to build accessories around (see RerAccessory).</summary>
    [MVC.HttpGet("/rer/v1/accessory-template.glb")]
    public MVC.IActionResult GetAccessoryTemplate()
    {
        Response.Headers.Add("cache-control", "public, max-age=86400");
        return File(AccessoryTemplate.Value, "model/gltf-binary", "rer-accessory-template.glb");
    }

    /// <summary>The full place file (scripts included) for the builder.</summary>
    [MVC.HttpGet("/rer/v1/places/{placeId:long}/file")]
    public async Task<MVC.IActionResult> GetPlaceFile(long placeId)
    {
        await CheckCanEdit(placeId);
        var content = await services.rerGame.GetPlaceContent(placeId);
        if (RerPlace.Check(content) != null)
            content = System.Text.Encoding.UTF8.GetBytes(RerPlace.DefaultPlaceJson()); // old non-RE:R file: start fresh
        Response.Headers.Add("cache-control", "no-store");
        return File(content, "application/json");
    }

    /// <summary>Save a new version of a place from the builder. Body: the place JSON.</summary>
    [MVC.HttpPost("/rer/v1/places/{placeId:long}/publish")]
    [MVC.RequestSizeLimit(RerPlace.MaxBytes + 1024)]
    public async Task<dynamic> Publish(long placeId)
    {
        await CheckCanEdit(placeId);
        var userId = safeUserSession.userId;
        await services.cooldown.CooldownCheck("Rer:Publish:" + userId, TimeSpan.FromSeconds(5));
        var content = await RerPlace.ReadAll(Request.Body);
        var problem = RerPlace.Check(content);
        if (problem != null) throw Bad(problem);
        await using var stream = new MemoryStream(content);
        var version = await services.assets.CreateAssetVersion(placeId, userId, stream);
        Writer.Info(LogGroup.AssetValidation, "user {0} published place {1} from the builder ({2} bytes)", userId, placeId, content.Length);
        return new { ok = true, version };
    }
}
