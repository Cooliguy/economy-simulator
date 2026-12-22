using Roblox.Services;

namespace Roblox.UnitTest;

public class EconomyRewardsTest
{
    private static EconomyConfiguration Defaults() => new()
    {
        PlaytimeTixPerMinute = 2,
        PlaytimeMinimumMinutes = 3,
        PlaytimeMaxTixPerSession = 120,
        PlaytimeMaxTixPer24Hours = 600,
        CreatorTixPerUniqueVisit = 1,
    };

    [Theory]
    [InlineData(0, 0)]
    [InlineData(2.9, 0)] // below the minimum session length
    [InlineData(3, 6)]
    [InlineData(10.99, 20)] // partial minutes don't count
    [InlineData(60, 120)] // hits the per-session cap exactly
    [InlineData(600, 120)] // capped
    public void PlaytimeTixFollowsRateMinimumAndSessionCap(double minutes, long expected)
    {
        Assert.Equal(expected, EconomyRewards.CalculatePlaytimeTix(TimeSpan.FromMinutes(minutes), 0, Defaults()));
    }

    [Fact]
    public void PlaytimeTixRespectsDailyCap()
    {
        var config = Defaults();
        Assert.Equal(20, EconomyRewards.CalculatePlaytimeTix(TimeSpan.FromMinutes(60), 580, config));
        Assert.Equal(0, EconomyRewards.CalculatePlaytimeTix(TimeSpan.FromMinutes(60), 600, config));
        Assert.Equal(0, EconomyRewards.CalculatePlaytimeTix(TimeSpan.FromMinutes(60), 10_000, config));
    }

    [Fact]
    public void PlaytimeTixNeverNegativeForOddInput()
    {
        var config = Defaults();
        Assert.Equal(0, EconomyRewards.CalculatePlaytimeTix(TimeSpan.FromMinutes(-5), 0, config));
        Assert.Equal(120, EconomyRewards.CalculatePlaytimeTix(TimeSpan.FromDays(400), -50, config));
        config.PlaytimeTixPerMinute = 0;
        Assert.Equal(0, EconomyRewards.CalculatePlaytimeTix(TimeSpan.FromMinutes(30), 0, config));
    }

    [Fact]
    public void CreatorsAreNotPaidForTheirOwnVisits()
    {
        var config = Defaults();
        Assert.False(EconomyRewards.ShouldPayCreatorForVisit(5, 5, config));
        Assert.True(EconomyRewards.ShouldPayCreatorForVisit(5, 6, config));
        Assert.True(EconomyRewards.ShouldPayCreatorForVisit(5, null, config));
        config.CreatorTixPerUniqueVisit = 0;
        Assert.False(EconomyRewards.ShouldPayCreatorForVisit(5, 6, config));
    }
}
