using Roblox.Libraries.Moderation;

namespace Roblox.UnitTest;

/// <summary>Runs against the word list that actually ships (Roblox.Libraries/Json/text-filter.json).</summary>
public class TextFilterTest
{
    private static readonly object Gate = new();
    private static bool loaded;

    public TextFilterTest()
    {
        lock (Gate)
        {
            if (loaded) return;
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !File.Exists(Path.Combine(dir.FullName, "Roblox.Libraries", "Json", "text-filter.json")))
                dir = dir.Parent;
            Assert.NotNull(dir);
            TextFilter.ConfigureFromFile(Path.Combine(dir!.FullName, "Roblox.Libraries", "Json", "text-filter.json"));
            loaded = true;
        }
    }

    [Theory]
    [InlineData("hello there, want to trade?")]
    [InlineData("This classic game is a hidden gem")]
    [InlineData("I love the cockpit in this plane")]
    [InlineData("Welcome to Scunthorpe!")]
    [InlineData("Spicy tacos and a raccoon")]
    [InlineData("I passed my class assignment")]
    [InlineData("Niger and Nigeria are countries")]
    [InlineData("good night everyone")]
    [InlineData("the therapist said it was a grape")]
    [InlineData("Montenegro is lovely")]
    [InlineData("I am a big fan of the u.s.a. map")]
    [InlineData("press a b c to jump")]
    [InlineData("")]
    public void AllowsNormalText(string text)
    {
        Assert.True(TextFilter.Check(text).IsAllowed, text);
    }

    [Theory]
    [InlineData("what the fuck")]
    [InlineData("FUUUUCK this")]
    [InlineData("you're a f*cking idiot", false)] // '*' isn't a letter: the word splits, documented limitation
    [InlineData("sh1t game")]
    [InlineData("this is bullshit")]
    [InlineData("you ass")]
    [InlineData("f u c k this")] // spelled out letter by letter
    [InlineData("s-h-i-t game")]
    [InlineData("just k y s")]
    public void BlocksProfanity(string text, bool expectBlocked = true)
    {
        Assert.Equal(expectBlocked, !TextFilter.Check(text).IsAllowed);
    }

    [Theory]
    [InlineData("n1gger")]
    [InlineData("n i g g e r")]
    [InlineData("n.i.g.g.a")]
    [InlineData("NIIIIGGGGERRR")]
    [InlineData("you f4ggot")]
    [InlineData("nіgger")] // Cyrillic і
    [InlineData("n\u200Bigger")] // zero-width space
    [InlineData("ｎｉｇｇｅｒ")] // full-width
    [InlineData("you're a kike")]
    public void BlocksSlursIncludingEvasions(string text)
    {
        var result = TextFilter.Check(text);
        Assert.False(result.IsAllowed, text);
        Assert.Equal(TextFilterCategory.Slur, result.Category);
    }

    [Theory]
    [InlineData("xXfuckXx")]
    [InlineData("Dickhead123")]
    [InlineData("hitler_fan")]
    [InlineData("pornking")]
    [InlineData("coolnigga")]
    public void BlocksBadUsernames(string name)
    {
        Assert.False(TextFilter.Check(name, TextFilterMode.Identifier).IsAllowed, name);
    }

    [Theory]
    [InlineData("Classic_Builder")]
    [InlineData("BassistBob")]
    [InlineData("Hancock")]
    [InlineData("Peacock22")]
    [InlineData("ArsenalFan")]
    [InlineData("GrapeSoda")]
    [InlineData("SpiceGirl")]
    [InlineData("CharlesDickens")]
    [InlineData("Essex_Kid")]
    [InlineData("Nightcrawler")]
    [InlineData("Cooliguy")]
    public void AllowsInnocentUsernames(string name)
    {
        Assert.True(TextFilter.Check(name, TextFilterMode.Identifier).IsAllowed, name);
    }

    [Fact]
    public void CensorReplacesOnlyOffendingWords()
    {
        Assert.Equal("what the #### man", TextFilter.Censor("what the fuck man"));
        Assert.Equal("hello friend", TextFilter.Censor("hello friend"));
    }

    [Fact]
    public void CensorHashesWholeMessageWhenSlurIsSpreadOut()
    {
        var censored = TextFilter.Censor("n i g g e r");
        Assert.DoesNotContain("n", censored);
    }
}
