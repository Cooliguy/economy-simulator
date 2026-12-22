using System.Diagnostics;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Json;
using Roblox.Rendering;
using Roblox.Website.Middleware;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;
using Microsoft.Net.Http.Headers;
using Roblox;
using Roblox.Services;
using Roblox.Services.App.FeatureFlags;
using Roblox.Website.Hubs;
using Roblox.Website.WebsiteModels;

var domain = AppDomain.CurrentDomain;
// Set a timeout interval of 5 seconds.
domain.SetData("REGEX_DEFAULT_MATCH_TIMEOUT", TimeSpan.FromSeconds(5));

IConfiguration configuration = new ConfigurationBuilder()
    .AddJsonFile("appsettings.json")
    .Build();

var builder = WebApplication.CreateBuilder(args);

// DB
Roblox.Services.Database.Configure(configuration.GetSection("Postgres").Value);
Roblox.Services.Cache.Configure(configuration.GetSection("Redis").Value);
#if RELEASE
// Influx DB metrics are optional: with no BaseUrl (as in appsettings.example.json) metrics are simply not recorded.
var influxUrl = configuration.GetSection("InfluxDB:Website:BaseUrl").Value;
if (!string.IsNullOrWhiteSpace(influxUrl))
    Roblox.Metrics.RobloxInfluxDb.Configure(influxUrl, configuration.GetSection("InfluxDB:Website:Authorization").Value);
#endif
// Config
// ---------------------------------------------------------------------------------------------------------------
// Secrets (Retro Economy: Redux hardening). The site refuses to start with a missing, short or known-public secret:
// several old checks compared against these values with "==", so an unset value used to let requests through.
// Generate values with e.g. `openssl rand -base64 48`.
// ---------------------------------------------------------------------------------------------------------------
var knownPublicSecrets = new HashSet<string>
{
    // These were hardcoded in the original public source code and must never be used.
    "503534DA-F2F8-4681-9B37-15EE9EAE88DC4D0FAE23-F672-4BC6-8D5F-E35A2939680DB1980985-AF9C-4B2E-B19E-67005FBAD27B",
    "5FA10C5C-8179-4E76-BF60-8E3CF9786C3C360F5313-2C0D-4A22-BCB6-6C47CF6683449267E62C-605B-4FB0-848B-FA48ECC4F581",
};
string RequireSecret(string key)
{
    var value = configuration.GetSection(key).Value;
    if (string.IsNullOrWhiteSpace(value) || value.Length < 32 || knownPublicSecrets.Contains(value) ||
        value.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
    {
        throw new Exception(
            $"appsettings.json: \"{key}\" must be set to a unique random secret of at least 32 characters (see appsettings.example.json).");
    }
    return value;
}
Roblox.Configuration.UserAgentBypassSecret = RequireSecret("Secrets:UserAgentBypass");
Roblox.Configuration.VerificationSecret = RequireSecret("Secrets:Verification");
Roblox.Libraries.Security.IpHasher.Configure(RequireSecret("Privacy:IpHashKey"));
Roblox.Configuration.TrustCloudflareHeaders = configuration.GetValue("Privacy:TrustCloudflareHeaders", false);

Roblox.Configuration.CdnBaseUrl = configuration.GetSection("CdnBaseUrl").Value;
Roblox.Configuration.AssetDirectory = configuration.GetSection("Directories:Asset").Value;
Roblox.Configuration.StorageDirectory = configuration.GetSection("Directories:Storage").Value;
Roblox.Configuration.ThumbnailsDirectory = configuration.GetSection("Directories:Thumbnails").Value;
Roblox.Configuration.GroupIconsDirectory = configuration.GetSection("Directories:GroupIcons").Value;
Roblox.Configuration.PublicDirectory = configuration.GetSection("Directories:Public").Value;
Roblox.Configuration.XmlTemplatesDirectory = configuration.GetSection("Directories:XmlTemplates").Value;
Roblox.Configuration.JsonDataDirectory = configuration.GetSection("Directories:JsonData").Value;
// Text filter: refuse to start without a word list rather than silently running unfiltered.
var textFilterPath = configuration.GetSection("Moderation:FilterListPath").Value;
if (string.IsNullOrWhiteSpace(textFilterPath))
    textFilterPath = Path.Combine(Roblox.Configuration.JsonDataDirectory ?? "", "text-filter.json");
Roblox.Configuration.TextFilterListPath = textFilterPath;
Roblox.Libraries.Moderation.TextFilter.ConfigureFromFile(textFilterPath);
Roblox.Configuration.AdminBundleDirectory = configuration.GetSection("Directories:AdminBundle").Value;
Roblox.Configuration.EconomyChatBundleDirectory = configuration.GetSection("Directories:EconomyChatBundle").Value;
Roblox.Configuration.BaseUrl = configuration.GetSection("BaseUrl").Value;
Roblox.Configuration.HCaptchaPublicKey = configuration.GetSection("HCaptcha:Public").Value;
Roblox.Configuration.HCaptchaPrivateKey = configuration.GetSection("HCaptcha:Private").Value;
Roblox.Configuration.GameServerAuthorization = RequireSecret("GameServerAuthorization");
Roblox.Configuration.BotAuthorization = configuration.GetSection("BotAuthorization").Value;
// RE:R game app: optional download link for the Play button, and ws/wss for game connections
Roblox.Configuration.RerClientDownloadUrl = configuration.GetSection("Rer:ClientDownloadUrl").Value ?? string.Empty;
var rerScheme = configuration.GetSection("Rer:GameSocketScheme").Value;
if (rerScheme is "ws" or "wss") Roblox.Configuration.RerGameSocketScheme = rerScheme;
// "relay" (default): game apps connect through the website (wss://site/rer/v1/play/port), which works behind
// Cloudflare and hosting panels. "direct": they connect to the game server's own address and ports 53640-53649.
Roblox.Configuration.RerGameConnectionDirect = configuration.GetSection("Rer:GameConnection").Value == "direct";
// The link scheme the Play button opens (the RE:R app registers rer-player and rbxrer). Letters, digits, + - . only.
var rerAppProtocol = configuration.GetSection("Rer:AppProtocol").Value;
if (!string.IsNullOrWhiteSpace(rerAppProtocol))
{
    if (System.Text.RegularExpressions.Regex.IsMatch(rerAppProtocol, "^[a-z][a-z0-9+.-]{1,31}$"))
        Roblox.Configuration.RerAppProtocol = rerAppProtocol;
    else
        Console.WriteLine("[warning] Rer:AppProtocol \"{0}\" is not a valid link scheme; using {1}", rerAppProtocol, Roblox.Configuration.RerAppProtocol);
}
IConfiguration gameServerConfig = new ConfigurationBuilder().AddJsonFile("game-servers.json").Build();
Roblox.Configuration.GameServerIpAddresses = gameServerConfig.GetSection("GameServers").Get<IEnumerable<GameServerConfigEntry>>();
Roblox.Configuration.RccAuthorization = RequireSecret("RccAuthorization");
Roblox.Configuration.AssetValidationServiceUrl =
    configuration.GetSection("AssetValidation:BaseUrl").Value;
Roblox.Configuration.AssetValidationServiceAuthorization = RequireSecret("AssetValidation:Authorization");
Roblox.Services.GameServerService.Configure(string.Join(Guid.NewGuid().ToString(), new int [16].Select(_ => Guid.NewGuid().ToString()))); // More TODO: If we every load balance, this will break
Roblox.Configuration.PackageShirtAssetId = long.Parse(configuration.GetSection("PackageShirtAssetId").Value);
Roblox.Configuration.PackagePantsAssetId = long.Parse(configuration.GetSection("PackagePantsAssetId").Value);
// Optional: only used to verify Twitter links on account applications.
var twitterBearer = configuration.GetSection("Twitter:Bearer").Value;
if (!string.IsNullOrWhiteSpace(twitterBearer))
    Roblox.Libraries.TwitterApi.TwitterApi.Configure(twitterBearer);
// Sign up asset ids
var assetIdsStart = configuration.GetSection("SignupAssetIds").GetChildren().Select(assetIdStr => long.Parse(assetIdStr.Value));
Roblox.Configuration.SignupAssetIds = assetIdsStart;
Roblox.Configuration.SignupAvatarAssetIds =
    configuration.GetSection("SignupAvatarAssetIds").GetChildren().Select(c => long.Parse(c.Value));
// Retro Economy: Redux economy tuning (optional section - defaults live in EconomyConfiguration)
var economySection = configuration.GetSection("Economy");
if (economySection.Exists())
    Roblox.Configuration.Economy = economySection.Get<Roblox.EconomyConfiguration>() ?? new Roblox.EconomyConfiguration();
#if DEBUG
Roblox.Configuration.RobloxAppPrefix = "rbxrerdev:";
#endif
FeatureFlags.StartUpdateFlagTask();
Roblox.Website.Filters.StaffFilter.Configure(long.Parse(configuration.GetSection("OwnerUserId").Value));
Roblox.Website.Controllers.ThumbnailsControllerV1.StartThumbnailFixLoop();

// Add services to the container.
builder.Services.AddRazorPages();
builder.Services.AddControllers().AddJsonOptions(o =>
{
    o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.JsonSerializerOptions.PropertyNamingPolicy = null;
});
builder.Services.AddSignalR();
// Learn more about configuring Swagger/OpenAPI at https://aka.ms/aspnetcore/swashbuckle
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SchemaGeneratorOptions.SchemaIdSelector = type => type.ToString();
    c.OperationFilter<SwaggerFileOperationFilter>();
});

var app = builder.Build();
// RE:R game connections through the site's own address (before anything that could redirect or block them)
Roblox.Website.Middleware.RerGameRelay.UseRerGameRelay(app);
app.UseRouting();

var prepareResponseForCache = (StaticFileResponseContext ctx) =>
{
    const int durationInSeconds = 86400 * 365;
    ctx.Context.Response.Headers[HeaderNames.CacheControl] = "public,max-age=" + durationInSeconds;
    ctx.Context.Response.Headers.Remove(HeaderNames.LastModified);
};

// Should be public
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(Roblox.Configuration.PublicDirectory + "UnsecuredContent/"),
    RequestPath = "/UnsecuredContent",
    OnPrepareResponse = prepareResponseForCache,
});

// CdnBaseUrl is empty on dev servers
if (string.IsNullOrWhiteSpace(Roblox.Configuration.CdnBaseUrl))
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(Roblox.Configuration.ThumbnailsDirectory),
        RequestPath = "/images/thumbnails",
        OnPrepareResponse = prepareResponseForCache,
    });

    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(Roblox.Configuration.GroupIconsDirectory),
        RequestPath = "/images/groups",
        OnPrepareResponse = prepareResponseForCache,
    });
}

app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(Roblox.Configuration.PublicDirectory + "img/"),
    RequestPath = "/img",
    OnPrepareResponse = prepareResponseForCache,
});

#if FALSE
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(Roblox.Configuration.EconomyChatBundleDirectory),
    RequestPath = "/chat",
    ServeUnknownFileTypes = false,
    OnPrepareResponse = prepareResponseForCache,
});
#endif

app.UseRobloxSessionMiddleware();
app.UseRobloxPlayerCorsMiddleware(); // cors varies depending on authentication status, so it must be after session middleware

app.UseRobloxCsrfMiddleware();
app.UseApplicationGuardMiddleware();
Roblox.Website.Middleware.ApplicationGuardMiddleware.Configure(RequireSecret("Authorization"));
Roblox.Website.Middleware.CsrfMiddleware.Configure(Guid.NewGuid().ToString() + Guid.NewGuid().ToString() + Guid.NewGuid().ToString()); // TODO: This would break if we ever load balance

#if DEBUG
// API explorer is a development tool only - don't publish the full API surface in production.
app.UseSwagger();
app.UseSwaggerUI();
#endif

app.UseMiddleware<FrontendProxyMiddleware>();
app.UseRobloxLoggingMiddleware();

app.UseExceptionHandler("/error");
// await CommandHandler.Configure("ws://localhost:3189", "hello world of deving 1234");
CommandHandler.Configure(configuration.GetSection("Render:BaseUrl").Value, configuration.GetSection("Render:Authorization").Value);

SessionMiddleware.Configure(RequireSecret("Jwt:Sessions"));
app.UseTimerMiddleware(); // Must always be last

Task.Run(async () =>
{
    await Task.Delay(TimeSpan.FromSeconds(5));
    using var assets = Roblox.Services.ServiceProvider.GetOrCreate<AssetsService>();
    await assets.FixAssetImagesWithoutMetadata();
});
// The main map and the starter games (owned by the site owner) and the starter faces in the catalog: made once the
// owner exists, checked every 5 minutes.
Task.Run(async () =>
{
    await Task.Delay(TimeSpan.FromSeconds(10));
    while (true)
    {
        try
        {
            using var rer = Roblox.Services.ServiceProvider.GetOrCreate<RerGameService>();
            await rer.EnsureMainPlace();
            using (var faces = Roblox.Services.ServiceProvider.GetOrCreate<StarterFacesService>())
                await faces.EnsureStarterFaces();
            using (var starterGames = Roblox.Services.ServiceProvider.GetOrCreate<StarterGamesService>())
                await starterGames.EnsureStarterGames();
            using (var cleanup = Roblox.Services.ServiceProvider.GetOrCreate<StarterItemsCleanupService>())
                await cleanup.RemoveOldStarterItems(); // once: the starter items the site no longer adds
            while (await rer.RedrawMissingAvatars() == 25) { } // draw all avatars that have no picture yet
        }
        catch (Exception e)
        {
            Console.WriteLine("[warning] could not make the main map: " + e.Message);
        }
        await Task.Delay(TimeSpan.FromMinutes(5));
    }
});

app.UseEndpoints(e =>
{
    e.MapHub<ChatHub>("/chat");
    e.MapControllers();
    e.MapRazorPages();
});

app.Run();
