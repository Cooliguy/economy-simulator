using Microsoft.AspNetCore.Mvc.RazorPages;
using Roblox.Models.Sessions;
using Roblox.Website.Controllers;

namespace Roblox.Website.Pages;

public class RobloxPageModel : PageModel
{
    protected ControllerServices services { get; } = new();
    public Roblox.Models.Sessions.UserSession? userSession
    {
        get
        {
            var dict = HttpContext.Items;
            if (dict.ContainsKey(Roblox.Website.Middleware.SessionMiddleware.CookieName))
                return (UserSession?)dict[Middleware.SessionMiddleware.CookieName];

            return null;
        }
    }

    public bool isAuthenticated => userSession != null;
    // Private on purpose: pages only ever get the hashed IP (privacy policy - raw IPs are never stored or shown).
    private string rawIpAddress => Roblox.Website.Controllers.ControllerBase.GetRequesterIpRaw(HttpContext);
    protected string hashedIp => Roblox.Website.Controllers.ControllerBase.GetIP(rawIpAddress);

    protected string GetIpHashWithSalt(string salt)
    {
        return Roblox.Website.Controllers.ControllerBase.GetIP(rawIpAddress, salt);
    }
    public string nonce { get; set; }
}