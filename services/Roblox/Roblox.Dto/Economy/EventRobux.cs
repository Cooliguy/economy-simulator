namespace Roblox.Dto.Economy;

/// <summary>
/// Result of a staff event Robux grant.
/// </summary>
public class EventRobuxGrantResult
{
    public Guid batchId { get; set; }
    /// <summary>Recipients that were actually paid (active accounts only).</summary>
    public IEnumerable<long> userIds { get; set; } = Array.Empty<long>();
    /// <summary>Requested recipients that were skipped (missing, banned or deleted accounts).</summary>
    public IEnumerable<long> skippedUserIds { get; set; } = Array.Empty<long>();
    public long amountEach { get; set; }
    public long totalAmount { get; set; }
}

/// <summary>
/// One row of the event Robux audit log, aggregated per grant batch.
/// </summary>
public class EventRobuxGrantLogEntry
{
    public Guid batchId { get; set; }
    public string eventName { get; set; } = string.Empty;
    public string reason { get; set; } = string.Empty;
    public long actorUserId { get; set; }
    public string? actorUsername { get; set; }
    public long amountEach { get; set; }
    public long recipientCount { get; set; }
    public long totalAmount { get; set; }
    public DateTime createdAt { get; set; }
}
