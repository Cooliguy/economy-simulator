// ReSharper disable InconsistentNaming
#pragma warning disable CS8618
namespace Roblox;

public class GameServerConfigEntry
{
    public string ip { get; set; }
    public string domain { get; set; }
    public int maxServerCount { get; set; }
}

/// <summary>
/// Retro Economy: Redux economy tuning. Tix are the everyday gameplay currency; Robux are only ever
/// distributed manually by staff (event grants). Every value can be overridden from the "Economy"
/// section of appsettings.json.
/// </summary>
/// <summary>Site branding shown in server-rendered pages. The Next.js frontend has the same values in lib/brand.js.</summary>
public static class Brand
{
    public const string Name = "Retro Economy: Redux";
    public const string ShortName = "RE:R";
}

public class EconomyConfiguration
{
    /// <summary>Tix granted once per day for visiting the site. 0 disables it.</summary>
    public long DailyTix { get; set; } = 10;
    /// <summary>Welcome bonus for new accounts (the original code gave 100 Robux).</summary>
    public long SignupTix { get; set; } = 100;
    /// <summary>Tix earned per full minute spent connected to a live game server.</summary>
    public long PlaytimeTixPerMinute { get; set; } = 2;
    /// <summary>Sessions shorter than this many minutes earn nothing (discourages join/leave farming).</summary>
    public int PlaytimeMinimumMinutes { get; set; } = 3;
    /// <summary>Maximum Tix a single play session can earn.</summary>
    public long PlaytimeMaxTixPerSession { get; set; } = 120;
    /// <summary>Maximum playtime Tix a user can earn in any rolling 24 hour window.</summary>
    public long PlaytimeMaxTixPer24Hours { get; set; } = 600;
    /// <summary>Tix paid to a game's creator (user or group) once per unique visitor per day. Self-visits never pay.</summary>
    public long CreatorTixPerUniqueVisit { get; set; } = 1;
    /// <summary>Tix cost of changing your username.</summary>
    public long UsernameChangeTixCost { get; set; } = 1000;
    /// <summary>Tix cost of creating a group.</summary>
    public long GroupCreationTixCost { get; set; } = 100;
    /// <summary>Cost of adding a role to a group (was 25 Robux).</summary>
    public long GroupRoleSetTixCost { get; set; } = 25;
    /// <summary>Largest amount of Robux a single event grant may give each recipient.</summary>
    public long EventRobuxMaxAmount { get; set; } = 10000;
    /// <summary>Largest number of recipients a single event grant may target.</summary>
    public int EventRobuxMaxRecipients { get; set; } = 500;
}

public static class Configuration
{
    public static EconomyConfiguration Economy { get; set; } = new();
    /// <summary>
    /// The site owner's user id (appsettings "OwnerUserId"). The owner implicitly holds every staff permission.
    /// Defaults to 0 (nobody) so an unconfigured install never silently grants admin to a random account.
    /// </summary>
    public static long OwnerUserId { get; set; }
    public static string CdnBaseUrl { get; set; }
    public static string StorageDirectory { get; set; }
    public static string AssetDirectory { get; set; }
    public static string PublicDirectory { get; set; }
    public static string ThumbnailsDirectory { get; set; }
    public static string GroupIconsDirectory { get; set; }
    public static string XmlTemplatesDirectory { get; set; }
    public static string JsonDataDirectory { get; set; }
    /// <summary>Path of the text filter word list (appsettings "Moderation:FilterListPath", default JsonData/text-filter.json).</summary>
    public static string TextFilterListPath { get; set; }
    public static string AdminBundleDirectory { get; set; }
    public static string EconomyChatBundleDirectory { get; set; }
    public static string BaseUrl { get; set; }
    public static string HCaptchaPublicKey { get; set; }
    public static string HCaptchaPrivateKey { get; set; }
    public static IEnumerable<GameServerConfigEntry> GameServerIpAddresses { get; set; }
    public static string GameServerAuthorization { get; set; }
    /// <summary>Where players download the RE:R game app (shown when the Play button finds no app). Optional.</summary>
    public static string RerClientDownloadUrl { get; set; } = string.Empty;
    /// <summary>"ws" or "wss": how the game app connects to game servers. Use wss when game ports sit behind TLS.</summary>
    public static string RerGameSocketScheme { get; set; } = "ws";
    /// <summary>False (default): game apps connect through the website's relay. True: straight to the game server.</summary>
    public static bool RerGameConnectionDirect { get; set; }
    /// <summary>
    /// The link scheme the Play button opens, e.g. rer-player://join/?placeId=... (appsettings Rer:AppProtocol).
    /// The RE:R app registers rer-player from v1.0.2 on and rbxrer in every version.
    /// </summary>
    public static string RerAppProtocol { get; set; } = "rbxrer";
    public static string RobloxAppPrefix { get; set; } = "rbxrer:";
    public static string AssetValidationServiceUrl { get; set; }
    public static string AssetValidationServiceAuthorization { get; set; }
    public static string BotAuthorization { get; set; }
    public static string RccAuthorization { get; set; }
    /// <summary>
    /// Signs the "uabypass1" captcha-bypass cookie (appsettings "Secrets:UserAgentBypass").
    /// Previously hardcoded in source - the old value is public and must never be reused.
    /// </summary>
    public static string UserAgentBypassSecret { get; set; } = string.Empty;
    /// <summary>
    /// Signs the account-verification phrase cookie (appsettings "Secrets:Verification").
    /// Previously hardcoded in source - the old value is public and must never be reused.
    /// </summary>
    public static string VerificationSecret { get; set; } = string.Empty;
    /// <summary>
    /// Only trust the Cloudflare "cf-connecting-ip" header when the site really sits behind Cloudflare
    /// (appsettings "Privacy:TrustCloudflareHeaders"). Otherwise clients could spoof their IP.
    /// </summary>
    public static bool TrustCloudflareHeaders { get; set; }
    public static long PackageShirtAssetId { get; set; }
    public static long PackagePantsAssetId { get; set; }
    private static IEnumerable<long>? _SignupAssetIds { get; set; }

    public static IEnumerable<long> SignupAssetIds
    {
        get => _SignupAssetIds ?? ArraySegment<long>.Empty;
        set
        {
            if (_SignupAssetIds != null)
                throw new Exception("Cannot set startup asset ids - they are not null.");
            _SignupAssetIds = value;
        }
    }
    private static IEnumerable<long>? _SignupAvatarAssetIds { get; set; }

    public static IEnumerable<long> SignupAvatarAssetIds
    {
        get => _SignupAvatarAssetIds ?? ArraySegment<long>.Empty;
        set
        {
            if (_SignupAvatarAssetIds != null)
                throw new Exception("Cannot set signup avatar asset ids, they are not null");
            _SignupAvatarAssetIds = value;
        }
    }

    public static string GameServerDomain => "gameserver.com"; // set to your game server's domain
}