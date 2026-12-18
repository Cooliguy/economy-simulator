using Dapper;
using Roblox.Dto.Moderation;
using Roblox.Libraries.Moderation;
using Roblox.Models.Users;
using Roblox.Services.Exceptions;

namespace Roblox.Services;

/// <summary>
/// RE:R moderation: the text filter gate, the human review queue for automated flags, and ban appeals.
/// Automated systems never ban on their own; they call <see cref="CreateFlag"/> and a staff member decides.
/// </summary>
public class ModerationService : ServiceBase, IService
{
    public const int AppealMinLength = 20;
    public const int AppealMaxLength = 2000;
    /// <summary>After a denied appeal, a user must wait this long before appealing the same ban again.</summary>
    public static readonly TimeSpan AppealCooldownAfterDenial = TimeSpan.FromDays(7);

    // ----- Text filter -----

    /// <summary>
    /// Throws <see cref="TextFilteredException"/> when <paramref name="text"/> breaks the filter. Slurs also create
    /// a review flag (at most one pending per user per day) so moderators can spot repeat offenders.
    /// </summary>
    /// <param name="fieldName">Shown to the user, e.g. "Your post" or "The game name".</param>
    public async Task EnsureAllowed(string? text, string fieldName, long? userId = null, TextFilterMode mode = TextFilterMode.Text)
    {
        var result = TextFilter.Check(text, mode);
        if (result.IsAllowed) return;
        if (result.Category == TextFilterCategory.Slur && userId is > 0)
        {
            try
            {
                await FlagTextFilterHit(userId.Value, fieldName, result.MatchedTerm);
            }
            catch (Exception e)
            {
                // Flagging must never let the text through or hide the user-facing error.
                Console.WriteLine("[warning] could not create text filter flag: " + e.Message);
            }
        }
        throw new TextFilteredException(fieldName);
    }

    /// <summary>Non-throwing variant for places that censor instead of rejecting (in-game chat).</summary>
    public string Censor(string? text) => TextFilter.Censor(text);

    /// <summary>
    /// Chat: profanity is censored with '#' so conversations keep flowing; slurs are rejected (and flagged).
    /// </summary>
    public async Task<string> FilterChat(string? text, long userId)
    {
        var result = TextFilter.Check(text);
        if (result.IsAllowed) return text ?? string.Empty;
        if (result.Category == TextFilterCategory.Slur)
            await EnsureAllowed(text, "Your message", userId);
        return TextFilter.Censor(text);
    }

    private async Task FlagTextFilterHit(long userId, string fieldName, string? term)
    {
        var recent = await db.QuerySingleOrDefaultAsync<long?>(
            "SELECT id FROM moderation_flag WHERE user_id = :user_id AND source = :source AND status = :status AND created_at > :since LIMIT 1",
            new
            {
                user_id = userId,
                source = (int)ModerationFlagSource.TextFilter,
                status = (int)ModerationFlagStatus.Pending,
                since = DateTime.UtcNow.AddDays(-1),
            });
        if (recent != null) return;
        await CreateFlag(userId, ModerationFlagSource.TextFilter, "Tried to post a slur", fieldName + ": \"" + term + "\"");
    }

    // ----- Review flags -----

    public async Task<long> CreateFlag(long userId, ModerationFlagSource source, string reason, string? details = null)
    {
        if (reason.Length > 255) reason = reason[..255];
        if (details is { Length: > 4096 }) details = details[..4096];
        return await db.QuerySingleAsync<long>(
            "INSERT INTO moderation_flag (user_id, source, reason, details) VALUES (:user_id, :source, :reason, :details) RETURNING id",
            new { user_id = userId, source = (int)source, reason, details });
    }

    /// <summary>
    /// Create a flag unless the same user already has a pending flag with the same source and reason inside
    /// <paramref name="window"/>. Keeps a misbehaving client from flooding the review queue.
    /// </summary>
    public async Task FlagOnce(long userId, ModerationFlagSource source, string reason, string? details, TimeSpan window)
    {
        var existing = await db.QuerySingleOrDefaultAsync<long?>(
            "SELECT id FROM moderation_flag WHERE user_id = :user_id AND source = :source AND reason = :reason AND status = :pending AND created_at > :since LIMIT 1",
            new
            {
                user_id = userId,
                source = (int)source,
                reason,
                pending = (int)ModerationFlagStatus.Pending,
                since = DateTime.UtcNow.Subtract(window),
            });
        if (existing == null)
            await CreateFlag(userId, source, reason, details);
    }

    public async Task<IEnumerable<ModerationFlagEntry>> GetFlags(ModerationFlagStatus? status, long? userId, int offset, int limit)
    {
        return await db.QueryAsync<ModerationFlagEntry>(
            @"SELECT f.id, f.user_id AS userId, u.username, f.source, f.reason, f.details, f.status,
                     f.reviewer_user_id AS reviewerUserId, r.username AS reviewerUsername, f.review_note AS reviewNote,
                     f.created_at AS createdAt, f.reviewed_at AS reviewedAt
              FROM moderation_flag f
              LEFT JOIN ""user"" u ON u.id = f.user_id
              LEFT JOIN ""user"" r ON r.id = f.reviewer_user_id
              WHERE (:status IS NULL OR f.status = :status) AND (:user_id IS NULL OR f.user_id = :user_id)
              ORDER BY f.id DESC LIMIT :limit OFFSET :offset",
            new { status = (int?)status, user_id = userId, limit = Math.Clamp(limit, 1, 100), offset = Math.Max(0, offset) });
    }

    public async Task ReviewFlag(long flagId, long reviewerUserId, ModerationFlagStatus newStatus, string? note)
    {
        if (newStatus == ModerationFlagStatus.Pending)
            throw new RobloxException(RobloxException.BadRequest, 0, "A flag can only be dismissed or marked as actioned");
        if (note is { Length: > 1024 }) note = note[..1024];
        var updated = await db.ExecuteAsync(
            "UPDATE moderation_flag SET status = :status, reviewer_user_id = :reviewer, review_note = :note, reviewed_at = now() WHERE id = :id AND status = :pending",
            new { status = (int)newStatus, reviewer = reviewerUserId, note, id = flagId, pending = (int)ModerationFlagStatus.Pending });
        if (updated == 0)
            throw new RobloxException(RobloxException.BadRequest, 0, "This flag does not exist or was already reviewed");
    }

    // ----- Ban appeals -----

    private static bool IsBanned(AccountStatus status) => status is AccountStatus.Suppressed or AccountStatus.Deleted or AccountStatus.Poisoned;

    private class LatestBan
    {
        public long id { get; set; }
        public string reason { get; set; } = string.Empty;
    }

    public async Task<IEnumerable<BanAppealEntry>> GetAppealsForUser(long userId)
    {
        return await db.QueryAsync<BanAppealEntry>(
            @"SELECT id, user_id AS userId, ban_id AS banId, ban_reason AS banReason, message, status,
                     staff_response AS staffResponse, created_at AS createdAt, reviewed_at AS reviewedAt
              FROM user_ban_appeal WHERE user_id = :user_id ORDER BY id DESC LIMIT 10",
            new { user_id = userId });
    }

    /// <summary>
    /// Why the user can't appeal right now, or null if they can.
    /// </summary>
    public async Task<string?> GetAppealBlockReason(long userId)
    {
        using var users = ServiceProvider.GetOrCreate<UsersService>(this);
        var info = await users.GetUserById(userId);
        if (!IsBanned(info.accountStatus))
            return "Your account is not banned.";
        var ban = await db.QuerySingleOrDefaultAsync<LatestBan>(
            "SELECT id, reason FROM user_ban WHERE user_id = :id ORDER BY id DESC LIMIT 1", new { id = userId });
        var appeals = (await GetAppealsForUser(userId)).ToList();
        if (appeals.Any(a => a.status == BanAppealStatus.Pending))
            return "You already have an appeal waiting for review.";
        var lastDenied = appeals.FirstOrDefault(a => a.status == BanAppealStatus.Denied && a.banId == ban?.id);
        if (lastDenied?.reviewedAt != null && lastDenied.reviewedAt.Value.Add(AppealCooldownAfterDenial) > DateTime.UtcNow)
            return "Your last appeal for this ban was denied. You can appeal again after " +
                   lastDenied.reviewedAt.Value.Add(AppealCooldownAfterDenial).ToString("f") + " (UTC).";
        return null;
    }

    public async Task<long> CreateAppeal(long userId, string? message)
    {
        message = (message ?? string.Empty).Trim();
        if (message.Length < AppealMinLength)
            throw new RobloxException(RobloxException.BadRequest, 0, $"Please explain your appeal in at least {AppealMinLength} characters.");
        if (message.Length > AppealMaxLength)
            throw new RobloxException(RobloxException.BadRequest, 0, $"Appeals can be at most {AppealMaxLength} characters.");
        var blocked = await GetAppealBlockReason(userId);
        if (blocked != null)
            throw new RobloxException(RobloxException.BadRequest, 0, blocked);
        // Slurs in an appeal are still flagged, but the appeal is rejected so staff aren't exposed to it.
        await EnsureAllowed(message, "Your appeal", userId);

        var ban = await db.QuerySingleOrDefaultAsync<LatestBan>(
            "SELECT id, reason FROM user_ban WHERE user_id = :id ORDER BY id DESC LIMIT 1", new { id = userId });
        try
        {
            return await db.QuerySingleAsync<long>(
                "INSERT INTO user_ban_appeal (user_id, ban_id, ban_reason, message) VALUES (:user_id, :ban_id, :ban_reason, :message) RETURNING id",
                new { user_id = userId, ban_id = ban?.id, ban_reason = ban?.reason, message });
        }
        catch (Npgsql.PostgresException e) when (e.SqlState == "23505")
        {
            // unique index user_ban_appeal_one_pending: a concurrent request already created one.
            throw new RobloxException(RobloxException.BadRequest, 0, "You already have an appeal waiting for review.");
        }
    }

    public async Task<IEnumerable<BanAppealEntry>> GetAppeals(BanAppealStatus? status, int offset, int limit)
    {
        return await db.QueryAsync<BanAppealEntry>(
            @"SELECT a.id, a.user_id AS userId, u.username, a.ban_id AS banId, a.ban_reason AS banReason, a.message, a.status,
                     a.reviewer_user_id AS reviewerUserId, r.username AS reviewerUsername, a.staff_response AS staffResponse,
                     a.created_at AS createdAt, a.reviewed_at AS reviewedAt
              FROM user_ban_appeal a
              LEFT JOIN ""user"" u ON u.id = a.user_id
              LEFT JOIN ""user"" r ON r.id = a.reviewer_user_id
              WHERE (:status IS NULL OR a.status = :status)
              ORDER BY a.id " + (status == BanAppealStatus.Pending ? "ASC" : "DESC") + @" LIMIT :limit OFFSET :offset",
            new { status = (int?)status, limit = Math.Clamp(limit, 1, 100), offset = Math.Max(0, offset) });
    }

    /// <summary>
    /// Accept (unban + log to moderation_unban) or deny an appeal. Returns the appellant's user id.
    /// </summary>
    public async Task<long> ReviewAppeal(long appealId, long reviewerUserId, bool accept, string? response)
    {
        response = response?.Trim();
        if (string.IsNullOrEmpty(response))
            throw new RobloxException(RobloxException.BadRequest, 0, "Please write a response for the user.");
        if (response.Length > 2000) response = response[..2000];

        return await InTransaction(async _ =>
        {
            var appellant = await db.QuerySingleOrDefaultAsync<long?>(
                "SELECT user_id FROM user_ban_appeal WHERE id = :id AND status = :pending FOR UPDATE",
                new { id = appealId, pending = (int)BanAppealStatus.Pending });
            if (appellant == null)
                throw new RobloxException(RobloxException.BadRequest, 0, "This appeal does not exist or was already reviewed");
            if (appellant.Value == reviewerUserId)
                throw new RobloxException(RobloxException.Forbidden, 0, "You cannot review your own appeal");

            await db.ExecuteAsync(
                "UPDATE user_ban_appeal SET status = :status, reviewer_user_id = :reviewer, staff_response = :response, reviewed_at = now() WHERE id = :id",
                new
                {
                    status = (int)(accept ? BanAppealStatus.Accepted : BanAppealStatus.Denied),
                    reviewer = reviewerUserId,
                    response,
                    id = appealId,
                });
            if (accept)
            {
                await db.ExecuteAsync("INSERT INTO moderation_unban (user_id, actor_id) VALUES (:user_id, :actor_id)",
                    new { user_id = appellant.Value, actor_id = reviewerUserId });
                await db.ExecuteAsync("DELETE FROM user_ban WHERE user_id = :id", new { id = appellant.Value });
                await db.ExecuteAsync("UPDATE \"user\" SET status = :ok WHERE id = :id AND status IN (:suppressed, :deleted, :poisoned)",
                    new
                    {
                        ok = (int)AccountStatus.Ok,
                        id = appellant.Value,
                        suppressed = (int)AccountStatus.Suppressed,
                        deleted = (int)AccountStatus.Deleted,
                        poisoned = (int)AccountStatus.Poisoned,
                    });
                UsersService.InvalidateUserInfo(appellant.Value);
            }
            return appellant.Value;
        });
    }

    public bool IsThreadSafe() => false;
    public bool IsReusable() => false;
}
