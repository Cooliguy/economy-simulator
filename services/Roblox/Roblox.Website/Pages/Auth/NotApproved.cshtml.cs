using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using Roblox.Dto.Moderation;
using Roblox.Dto.Users;
using Roblox.Models.Sessions;
using Roblox.Models.Users;
using Roblox.Services.Exceptions;
using Roblox.Website.Controllers;

namespace Roblox.Website.Pages;

public class NotApproved : RobloxPageModel
{
    public UserBanEntry? ban { get; set; }
    public bool unlockAccount { get; set; }

    // RE:R ban appeals
    public List<BanAppealEntry> appeals { get; set; } = new();
    /// <summary>Null when the user may submit an appeal right now.</summary>
    public string? appealBlockedReason { get; set; }
    [BindProperty]
    public string? appealMessage { get; set; }
    public string? appealError { get; set; }
    public bool appealSubmitted { get; set; }

    private async Task LoadAppeals()
    {
        if (userSession == null || ban == null) return;
        appeals = (await services.moderation.GetAppealsForUser(userSession.userId)).ToList();
        // Temporary bans that have run out are unlocked with the button, no appeal needed.
        appealBlockedReason = ban.canUnlock ? "Your ban has expired." : await services.moderation.GetAppealBlockReason(userSession.userId);
    }

    private async Task LoadBan()
    {
        if (userSession == null) return;
        try
        {
            ban = await services.users.GetBanData(userSession.userId);
        }
        catch (RecordNotFoundException)
        {
            if (userSession.accountStatus == AccountStatus.Ok) return;
            // TODO: Report this - means accountStatus is invalid or ban doesn't exist when it should.
            ban = new()
            {
                reason = "Reason was not specified. Please contact us via our contact page.",
                createdAt = DateTime.UtcNow,
            };
        }
    }
    public async Task<IActionResult> OnGet()
    {
        await LoadBan();
        if (ban == null)
            return Redirect("/home");
        await LoadAppeals();
        return new PageResult();
    }

    public async Task<IActionResult> OnPostAppeal()
    {
        await LoadBan();
        if (ban == null || userSession == null)
            return Redirect("/home");
        try
        {
            await services.cooldown.CooldownCheck("BanAppeal:Submit:" + userSession.userId, TimeSpan.FromSeconds(30));
            await services.moderation.CreateAppeal(userSession.userId, appealMessage);
            appealSubmitted = true;
            appealMessage = null;
        }
        catch (RobloxException e)
        {
            appealError = e.errorMessage;
        }
        catch (Roblox.Services.CooldownException)
        {
            appealError = "Please wait a moment before trying again.";
        }
        await LoadAppeals();
        return new PageResult();
    }

    public async Task<IActionResult> OnPost()
    {
        await LoadBan();
        if (ban == null)
            return Redirect("/home");
        if (ban.canUnlock && userSession != null)
        {
            await services.users.DeleteBan(userSession.userId);
            return new RedirectResult("/home");
        }

        await LoadAppeals();
        return new PageResult();
    }
}