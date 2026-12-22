namespace Roblox.Dto.Moderation;

public enum ModerationFlagSource
{
    TextFilter = 1,
    AntiCheat = 2,
    UserReport = 3,
    Other = 4,
}

public enum ModerationFlagStatus
{
    Pending = 1,
    Dismissed = 2,
    Actioned = 3,
}

public enum BanAppealStatus
{
    Pending = 1,
    Accepted = 2,
    Denied = 3,
}

public class ModerationFlagEntry
{
    public long id { get; set; }
    public long userId { get; set; }
    public string? username { get; set; }
    public ModerationFlagSource source { get; set; }
    public string reason { get; set; } = string.Empty;
    public string? details { get; set; }
    public ModerationFlagStatus status { get; set; }
    public long? reviewerUserId { get; set; }
    public string? reviewerUsername { get; set; }
    public string? reviewNote { get; set; }
    public DateTime createdAt { get; set; }
    public DateTime? reviewedAt { get; set; }
}

public class BanAppealEntry
{
    public long id { get; set; }
    public long userId { get; set; }
    public string? username { get; set; }
    public long? banId { get; set; }
    public string? banReason { get; set; }
    public string message { get; set; } = string.Empty;
    public BanAppealStatus status { get; set; }
    public long? reviewerUserId { get; set; }
    public string? reviewerUsername { get; set; }
    public string? staffResponse { get; set; }
    public DateTime createdAt { get; set; }
    public DateTime? reviewedAt { get; set; }
}
