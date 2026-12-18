using System.Diagnostics;
using Roblox.Libraries.Security;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Roblox.Models.Sessions;
using Roblox.Services;
using Roblox.Services.Exceptions;

namespace Roblox.Website.Controllers
{
    public class ControllerBase : Microsoft.AspNetCore.Mvc.ControllerBase
    {
        protected ControllerServices services { get; set; }
        
#if DEBUG
        public UserSession? userSessionForTests { get; set; }
#endif

        protected Roblox.Models.Sessions.UserSession? userSession
        {
            get
            {
#if DEBUG
                if (userSessionForTests != null)
                    return userSessionForTests;
#endif
                var dict = HttpContext.Items;
                if (dict.ContainsKey(Roblox.Website.Middleware.SessionMiddleware.CookieName))
                {
                    return (UserSession?)dict[Middleware.SessionMiddleware.CookieName];
                }

                return null;
            }
        }

        /// <summary>
        /// Equivalent to userSession but it will throw "Unauthorized" if user is not logged in.
        /// </summary>
        /// <exception cref="RobloxException"></exception>
        protected Roblox.Models.Sessions.UserSession safeUserSession
        {
            get
            {
                if (userSession == null)
                    throw new RobloxException(401, 0, "Unauthorized");
                return userSession;
            }
        }

        public ControllerBase()
        {
            services = new ControllerServicesExtended();
        }

        /// <summary>
        /// The requester's raw IP address. NEVER store, log or display this value - pass it straight to
        /// <see cref="GetIP(string, string?)"/>. The Cloudflare header is only honoured when
        /// Privacy:TrustCloudflareHeaders is enabled or the request comes from Cloudflare's own addresses;
        /// otherwise anyone could spoof it to dodge rate limits.
        /// </summary>
        public static string GetRequesterIpRaw(HttpContext ctx)
        {
            Debug.Assert(ctx != null);
            var headers = ctx.Request.Headers;
            // The header is believed when the site is set to trust it, or when the request really came from
            // Cloudflare (or a Cloudflare Tunnel on this machine): otherwise every visitor would look like a
            // Cloudflare server, and the game app's join check (same IP as the browser) would fail.
            if ((Roblox.Configuration.TrustCloudflareHeaders || Roblox.Services.CloudflareAddresses.IsTrustedProxy(ctx.Connection.RemoteIpAddress))
                && headers.TryGetValue("cf-connecting-ip", out var cfIp) && !string.IsNullOrWhiteSpace(cfIp))
            {
                return cfIp.ToString();
            }

            var ipString = ctx.Connection.RemoteIpAddress?.ToString();
            if (string.IsNullOrEmpty(ipString))
                throw new Exception("Bad IP address - empty or null string");
            return ipString;
        }

        private string GetRequesterIpRaw()
        {
            return GetRequesterIpRaw(HttpContext);
        }

        /// <summary>
        /// GetIP returns a one-way, keyed hash (HMAC-SHA256) of an IP address. Only this hash may be stored
        /// (redis rate-limit keys, alt detection) - see <see cref="IpHasher"/>.
        /// </summary>
        /// <remarks>
        /// The specific hash format should not matter, in case we need to update this some day.
        /// </remarks>
        /// <returns>A base64 hash</returns>
        public static string GetIP(string trueIp, string? salt = null)
        {
            return IpHasher.Hash(trueIp, salt);
        }

        /// <summary>
        /// Get the request's IP hash
        /// </summary>
        /// <returns></returns>
        protected string GetIP(string? salt = null)
        {
            return GetIP(GetRequesterIpRaw(), salt);
        }
    }
}

