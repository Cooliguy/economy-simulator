using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Roblox.Libraries.Moderation;

public enum TextFilterCategory
{
    None,
    Profanity,
    Slur,
}

public enum TextFilterMode
{
    /// <summary>Free text (posts, descriptions, chat). Profanity is matched as whole words only.</summary>
    Text,
    /// <summary>Identifiers such as usernames, which have no word boundaries ("xXbadwordXx"). Every list is substring-matched.</summary>
    Identifier,
}

public class TextFilterResult
{
    public bool IsAllowed => Category == TextFilterCategory.None;
    public TextFilterCategory Category { get; init; }
    /// <summary>The list entry that matched. For moderator logs only; never show it back to the user.</summary>
    public string? MatchedTerm { get; init; }

    public static readonly TextFilterResult Clean = new() { Category = TextFilterCategory.None };
}

/// <summary>
/// The word lists, loaded from JSON (Directories:JsonData/text-filter.json by default):
/// <code>{ "slurs": [], "wholeWordSlurs": [], "profanity": [], "identifierOnly": [], "allow": [] }</code>
/// </summary>
public class TextFilterLists
{
    /// <summary>Matched anywhere, even inside other words or split by spaces/symbols ("n i g g"). Use for unambiguous terms only.</summary>
    public List<string> slurs { get; set; } = new();
    /// <summary>Slurs that are also substrings of normal words (e.g. "spic" in "spicy"), so only matched as whole words in free text.</summary>
    public List<string> wholeWordSlurs { get; set; } = new();
    /// <summary>Swear words; whole words in free text, substrings in identifiers.</summary>
    public List<string> profanity { get; set; } = new();
    /// <summary>Only checked in identifiers (usernames, group names), as substrings. For words that are fine in
    /// discussion but not as a name, e.g. historical figures.</summary>
    public List<string> identifierOnly { get; set; } = new();
    /// <summary>Innocent words that contain a listed term ("scunthorpe", "cockpit"). They are removed before matching.</summary>
    public List<string> allow { get; set; } = new();
}

/// <summary>
/// Configurable profanity/slur filter. Thread-safe; the active lists can be swapped at runtime with <see cref="Configure"/>.
/// <para>
/// Evasion handling: text is lower-cased, accents and zero-width characters are stripped, common look-alike
/// characters (Cyrillic/Greek homoglyphs, full-width letters) and leetspeak (0→o, 1→i, 3→e, 4→a, 5→s, 7→t, @→a, $→s)
/// are mapped to Latin letters, and every list entry is compiled so each letter may repeat ("niiiigg").
/// A run of N identical letters in an entry must still appear at least N times, so "nigg" does not match "night".
/// </para>
/// </summary>
public static class TextFilter
{
    private sealed class TermSet
    {
        public string[] Terms = Array.Empty<string>();
        public int[] LetterCounts = Array.Empty<int>();
        public Regex[] Anchored = Array.Empty<Regex>();
        public Regex[] Unanchored = Array.Empty<Regex>();
    }

    private sealed class CompiledLists
    {
        public TermSet Slurs = new();
        public TermSet WholeWordSlurs = new();
        public TermSet Profanity = new();
        public TermSet IdentifierOnly = new();
        public string[] Allow = Array.Empty<string>();
    }

    /// <summary>In usernames, terms shorter than this only match a whole token ("ass" must not block "Classic").</summary>
    public const int IdentifierSubstringMinimumLength = 4;

    private static volatile CompiledLists lists = Compile(new TextFilterLists());

    public static int TermCount { get; private set; }

    public static void Configure(TextFilterLists newLists)
    {
        lists = Compile(newLists);
        TermCount = newLists.slurs.Count + newLists.wholeWordSlurs.Count + newLists.profanity.Count + newLists.identifierOnly.Count;
    }

    public static void ConfigureFromFile(string path)
    {
        var json = File.ReadAllText(path);
        var parsed = JsonSerializer.Deserialize<TextFilterLists>(json, new JsonSerializerOptions
        {
            ReadCommentHandling = JsonCommentHandling.Skip,
            AllowTrailingCommas = true,
        }) ?? throw new InvalidDataException("Text filter list is empty: " + path);
        Configure(parsed);
    }

    private static readonly Dictionary<char, char> CharMap = new()
    {
        // leetspeak
        ['0'] = 'o', ['1'] = 'i', ['!'] = 'i', ['|'] = 'i', ['3'] = 'e', ['4'] = 'a', ['@'] = 'a',
        ['5'] = 's', ['$'] = 's', ['7'] = 't', ['+'] = 't', ['8'] = 'b', ['9'] = 'g', ['6'] = 'g',
        // Cyrillic homoglyphs
        ['а'] = 'a', ['в'] = 'b', ['е'] = 'e', ['ё'] = 'e', ['к'] = 'k', ['м'] = 'm', ['н'] = 'h', ['о'] = 'o',
        ['р'] = 'p', ['с'] = 'c', ['т'] = 't', ['у'] = 'y', ['х'] = 'x', ['і'] = 'i', ['ї'] = 'i', ['ј'] = 'j',
        ['ѕ'] = 's', ['ԁ'] = 'd', ['ɡ'] = 'g', ['ı'] = 'i',
        // Greek homoglyphs
        ['α'] = 'a', ['β'] = 'b', ['ε'] = 'e', ['ι'] = 'i', ['κ'] = 'k', ['ν'] = 'v', ['ο'] = 'o', ['ρ'] = 'p',
        ['τ'] = 't', ['υ'] = 'u', ['χ'] = 'x',
    };

    /// <summary>
    /// Lower-case, strip accents and invisible characters, map homoglyphs/leetspeak. Keeps spaces and punctuation.
    /// </summary>
    public static string Normalize(string? input)
    {
        if (string.IsNullOrEmpty(input)) return string.Empty;
        // NFKD splits accents off letters and folds full-width/compatibility forms (ｆ → f, ﬁ → fi).
        var decomposed = input.Normalize(NormalizationForm.FormKD).ToLowerInvariant();
        var sb = new StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(c);
            if (category is UnicodeCategory.NonSpacingMark or UnicodeCategory.EnclosingMark or UnicodeCategory.Format)
                continue; // accents, zero-width joiners/spaces, bidi marks
            if (CharMap.TryGetValue(c, out var mapped))
                sb.Append(mapped);
            else
                sb.Append(c);
        }
        return sb.ToString();
    }

    private static string LettersOnly(string normalized)
    {
        var sb = new StringBuilder(normalized.Length);
        foreach (var c in normalized)
        {
            if (c is >= 'a' and <= 'z') sb.Append(c);
        }
        return sb.ToString();
    }

    private static readonly Regex WordSplitter = new("[^a-z]+", RegexOptions.Compiled);

    /// <summary>Build "n+i+g{2,}" style patterns: each run of N equal letters must appear at least N times.</summary>
    private static string RepeatTolerantPattern(string term)
    {
        var letters = LettersOnly(Normalize(term));
        var sb = new StringBuilder();
        var i = 0;
        while (i < letters.Length)
        {
            var c = letters[i];
            var run = 1;
            while (i + run < letters.Length && letters[i + run] == c) run++;
            sb.Append(c);
            sb.Append(run == 1 ? "+" : "{" + run + ",}");
            i += run;
        }
        return sb.ToString();
    }

    private static readonly TimeSpan MatchTimeout = TimeSpan.FromMilliseconds(100);

    private static TermSet CompileSet(IEnumerable<string> source)
    {
        var terms = source.Where(t => !string.IsNullOrWhiteSpace(t) && LettersOnly(Normalize(t)).Length > 0)
            .Distinct().ToArray();
        var patterns = terms.Select(RepeatTolerantPattern).ToArray();
        const RegexOptions options = RegexOptions.Compiled | RegexOptions.CultureInvariant;
        return new TermSet
        {
            Terms = terms,
            LetterCounts = terms.Select(t => LettersOnly(Normalize(t)).Length).ToArray(),
            // A leading/trailing '*' in the list entry drops that anchor: "fuck*" also matches "fucking".
            Anchored = terms.Select((t, i) => new Regex(
                (t.TrimEnd().StartsWith('*') ? "" : "^") + patterns[i] + (t.TrimEnd().EndsWith('*') ? "" : "$"),
                options, MatchTimeout)).ToArray(),
            Unanchored = patterns.Select(p => new Regex(p, options, MatchTimeout)).ToArray(),
        };
    }

    private static CompiledLists Compile(TextFilterLists source)
    {
        return new CompiledLists
        {
            Slurs = CompileSet(source.slurs),
            WholeWordSlurs = CompileSet(source.wholeWordSlurs),
            Profanity = CompileSet(source.profanity),
            IdentifierOnly = CompileSet(source.identifierOnly),
            // Longest first so "scunthorpe" is removed before a shorter allow-entry could split it.
            Allow = source.allow.Select(a => LettersOnly(Normalize(a))).Where(a => a.Length > 0)
                .Distinct().OrderByDescending(a => a.Length).ToArray(),
        };
    }

    private static string RemoveAllowed(string lettersOnly, CompiledLists l)
    {
        foreach (var allowed in l.Allow)
        {
            if (lettersOnly.Contains(allowed, StringComparison.Ordinal))
                lettersOnly = lettersOnly.Replace(allowed, "|", StringComparison.Ordinal);
        }
        return lettersOnly;
    }

    private static bool SafeIsMatch(Regex regex, string value)
    {
        try
        {
            return regex.IsMatch(value);
        }
        catch (RegexMatchTimeoutException)
        {
            return true; // fail closed on pathological input
        }
    }

    /// <param name="minimumLetters">Skip terms with fewer letters than this (0 = check all).</param>
    private static string? FirstMatch(TermSet set, bool anchored, string value, int minimumLetters = 0)
    {
        var patterns = anchored ? set.Anchored : set.Unanchored;
        for (var i = 0; i < patterns.Length; i++)
        {
            if (set.LetterCounts[i] < minimumLetters) continue;
            if (SafeIsMatch(patterns[i], value)) return set.Terms[i];
        }
        return null;
    }

    private static TextFilterResult Hit(TextFilterCategory category, string term) =>
        new() { Category = category, MatchedTerm = term };

    public static TextFilterResult Check(string? text, TextFilterMode mode = TextFilterMode.Text)
    {
        if (string.IsNullOrWhiteSpace(text)) return TextFilterResult.Clean;
        var l = lists;
        var normalized = Normalize(text);

        // 1. Unambiguous slurs: search the whole message with spaces/symbols removed, so "n.i.g g" is caught.
        //    Allow-listed words are cut out first and act as separators.
        var segments = RemoveAllowed(LettersOnly(normalized), l).Split('|');
        foreach (var segment in segments)
        {
            var slur = FirstMatch(l.Slurs, false, segment);
            if (slur != null) return Hit(TextFilterCategory.Slur, slur);
        }

        // 2. Whole words: split on anything that isn't a letter, skipping allow-listed words.
        //    Runs of single letters ("f u c k", "k-y-s") are also joined back into one word, so spacing a
        //    word out doesn't get around the whole-word lists. Real words are never joined, so "a big fan"
        //    or "go to class" are unaffected.
        TextFilterResult? CheckWord(string word)
        {
            if (word.Length == 0 || l.Allow.Contains(word)) return null;
            var s = FirstMatch(l.WholeWordSlurs, true, word);
            if (s != null) return Hit(TextFilterCategory.Slur, s);
            var p = FirstMatch(l.Profanity, true, word);
            if (p != null) return Hit(TextFilterCategory.Profanity, p);
            return null;
        }
        var spelledOut = new StringBuilder();
        foreach (var rawWord in WordSplitter.Split(normalized).Append(string.Empty))
        {
            if (rawWord.Length == 1)
            {
                spelledOut.Append(rawWord);
                continue;
            }
            if (spelledOut.Length > 1)
            {
                var joined = CheckWord(spelledOut.ToString());
                if (joined != null) return joined;
            }
            spelledOut.Clear();
            var hit = CheckWord(rawWord);
            if (hit != null) return hit;
        }

        // 3. Identifiers have no word boundaries ("xXbadwordXx"), so longer terms are also searched as substrings.
        if (mode == TextFilterMode.Identifier)
        {
            foreach (var segment in segments)
            {
                var s = FirstMatch(l.WholeWordSlurs, false, segment, IdentifierSubstringMinimumLength);
                if (s != null) return Hit(TextFilterCategory.Slur, s);
                var p = FirstMatch(l.Profanity, false, segment, IdentifierSubstringMinimumLength);
                if (p != null) return Hit(TextFilterCategory.Profanity, p);
                var n = FirstMatch(l.IdentifierOnly, false, segment);
                if (n != null) return Hit(TextFilterCategory.Profanity, n);
            }
        }
        return TextFilterResult.Clean;
    }

    /// <summary>
    /// Replace offending words with '#' (classic chat filtering). If a slur is spelled out across several
    /// words ("n i g g"), the whole message is hashed, because individual words can't be singled out.
    /// </summary>
    public static string Censor(string? text)
    {
        if (string.IsNullOrEmpty(text)) return text ?? string.Empty;
        if (Check(text).IsAllowed) return text;

        var parts = Regex.Split(text, @"(\s+)");
        var sb = new StringBuilder(text.Length);
        var censoredAny = false;
        foreach (var part in parts)
        {
            if (part.Length == 0 || char.IsWhiteSpace(part[0]))
            {
                sb.Append(part);
                continue;
            }
            if (!Check(part).IsAllowed)
            {
                sb.Append(new string('#', part.Length));
                censoredAny = true;
            }
            else
            {
                sb.Append(part);
            }
        }
        var result = sb.ToString();
        if (!censoredAny || !Check(result).IsAllowed)
            return Regex.Replace(text, @"\S", "#");
        return result;
    }
}
