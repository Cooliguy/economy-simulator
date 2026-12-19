namespace Roblox.Services;

/// <summary>
/// Pure reward maths for the Retro Economy: Redux Tix economy. Kept free of database/redis access so it can be
/// unit tested in isolation.
/// </summary>
public static class EconomyRewards
{
    /// <summary>
    /// Calculate how many Tix a finished play session earns.
    /// </summary>
    /// <param name="sessionLength">How long the player was connected to the game server.</param>
    /// <param name="earnedInLast24Hours">Playtime Tix the user already earned in the rolling 24 hour window.</param>
    /// <param name="config">Economy tuning values.</param>
    /// <returns>Tix to grant (never negative).</returns>
    public static long CalculatePlaytimeTix(TimeSpan sessionLength, long earnedInLast24Hours, EconomyConfiguration config)
    {
        if (config.PlaytimeTixPerMinute <= 0)
            return 0;
        if (sessionLength <= TimeSpan.Zero)
            return 0;
        // A session can never legitimately be longer than a day; clamp so a stuck/forgotten session row
        // can't produce an absurd reward (the per-session cap would catch it anyway, this just avoids overflow).
        if (sessionLength > TimeSpan.FromDays(1))
            sessionLength = TimeSpan.FromDays(1);

        var minutes = (long)Math.Floor(sessionLength.TotalMinutes);
        if (minutes < config.PlaytimeMinimumMinutes)
            return 0;

        var earned = minutes * config.PlaytimeTixPerMinute;
        if (config.PlaytimeMaxTixPerSession > 0)
            earned = Math.Min(earned, config.PlaytimeMaxTixPerSession);

        if (config.PlaytimeMaxTixPer24Hours > 0)
        {
            var remaining = config.PlaytimeMaxTixPer24Hours - Math.Max(0, earnedInLast24Hours);
            earned = Math.Min(earned, remaining);
        }

        return Math.Max(0, earned);
    }

    /// <summary>
    /// Whether a visit should pay the game's creator. Creators never earn from visiting their own game.
    /// </summary>
    /// <param name="visitorUserId">The player who joined.</param>
    /// <param name="creatorOwnerUserId">The user who owns the game (for group games: the group owner).</param>
    /// <param name="config">Economy tuning values.</param>
    public static bool ShouldPayCreatorForVisit(long visitorUserId, long? creatorOwnerUserId, EconomyConfiguration config)
    {
        if (config.CreatorTixPerUniqueVisit <= 0)
            return false;
        if (creatorOwnerUserId != null && creatorOwnerUserId.Value == visitorUserId)
            return false;
        return true;
    }
}
