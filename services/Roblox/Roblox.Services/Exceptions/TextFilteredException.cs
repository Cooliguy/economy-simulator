namespace Roblox.Services.Exceptions;

/// <summary>
/// Thrown when user-provided text is rejected by the RE:R text filter. Surfaces as HTTP 400 with a friendly message;
/// the matched word is deliberately not included so the filter can't be probed term by term.
/// </summary>
public class TextFilteredException : RobloxException
{
    public const int FilteredErrorCode = 9001;
    public string fieldName { get; }

    public TextFilteredException(string fieldName) : base(BadRequest, FilteredErrorCode,
        fieldName + " contains words that aren't allowed on Retro Economy: Redux. Please change it and try again.")
    {
        this.fieldName = fieldName;
    }
}
