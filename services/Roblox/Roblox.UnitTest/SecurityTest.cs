using Roblox.Libraries.Security;

namespace Roblox.UnitTest;

public class IpHasherTest
{
    private const string TestKey = "unit-test-key-unit-test-key-unit-test-key-0123";

    public IpHasherTest()
    {
        IpHasher.Configure(TestKey);
    }

    [Fact]
    public void RejectsShortKeys()
    {
        Assert.Throws<ArgumentException>(() => IpHasher.Configure("too-short"));
        Assert.Throws<ArgumentException>(() => IpHasher.Configure(null));
        IpHasher.Configure(TestKey);
    }

    [Fact]
    public void HashIsDeterministicAndHidesTheIp()
    {
        var a = IpHasher.Hash("203.0.113.7");
        var b = IpHasher.Hash("203.0.113.7");
        Assert.Equal(a, b);
        Assert.DoesNotContain("203.0.113.7", a);
        Assert.Equal(44, a.Length); // base64 of 32 bytes
    }

    [Fact]
    public void DifferentIpsAndSaltsProduceDifferentHashes()
    {
        Assert.NotEqual(IpHasher.Hash("203.0.113.7"), IpHasher.Hash("203.0.113.8"));
        Assert.NotEqual(IpHasher.Hash("203.0.113.7", "login"), IpHasher.Hash("203.0.113.7", "signup"));
    }

    [Fact]
    public void HashDependsOnTheSecretKey()
    {
        var withFirstKey = IpHasher.Hash("203.0.113.7");
        IpHasher.Configure(TestKey + "-different");
        var withSecondKey = IpHasher.Hash("203.0.113.7");
        IpHasher.Configure(TestKey);
        Assert.NotEqual(withFirstKey, withSecondKey);
    }

    [Theory]
    [InlineData("::ffff:203.0.113.7", "203.0.113.7")]
    [InlineData(" 203.0.113.7 ", "203.0.113.7")]
    [InlineData("2001:db8:1234:5678:aaaa:bbbb:cccc:dddd", "2001:db8:1234:5678::")]
    [InlineData("2001:db8:1234:5678::1", "2001:db8:1234:5678::")]
    public void NormalizesEquivalentAddresses(string input, string expected)
    {
        Assert.Equal(expected, IpHasher.Normalize(input));
    }

    [Fact]
    public void SameIpv6PrefixHashesTheSame()
    {
        // Privacy-extension addresses rotate the lower 64 bits; rate limits must still apply per /64.
        Assert.Equal(IpHasher.Hash("2001:db8:1:2::abcd"), IpHasher.Hash("2001:db8:1:2:ffff::1"));
    }
}

public class SecretComparerTest
{
    [Fact]
    public void MatchesEqualSecrets()
    {
        Assert.True(SecretComparer.SafeEquals("correct horse battery staple", "correct horse battery staple"));
    }

    [Theory]
    [InlineData("wrong", "correct horse battery staple")]
    [InlineData("correct horse battery stapl", "correct horse battery staple")]
    [InlineData("", "correct horse battery staple")]
    [InlineData(null, "correct horse battery staple")]
    [InlineData("", "")]       // an unset secret must never authorize an empty header
    [InlineData(null, null)]
    [InlineData("anything", null)]
    public void FailsClosed(string? provided, string? expected)
    {
        Assert.False(SecretComparer.SafeEquals(provided, expected));
    }
}
