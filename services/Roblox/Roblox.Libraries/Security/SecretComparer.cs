using System.Security.Cryptography;
using System.Text;

namespace Roblox.Libraries.Security;

/// <summary>
/// Safe comparison of shared secrets (RCC access keys, game server authorization, bot keys, ...).
/// </summary>
public static class SecretComparer
{
    /// <summary>
    /// Constant-time comparison that FAILS CLOSED: if the expected secret is not configured (null/empty) nothing
    /// matches - not even an empty or missing header. Plain "==" would let a request without the header through
    /// whenever the setting is missing.
    /// </summary>
    public static bool SafeEquals(string? provided, string? expected)
    {
        if (string.IsNullOrEmpty(expected) || string.IsNullOrEmpty(provided))
            return false;
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(provided), Encoding.UTF8.GetBytes(expected));
    }
}
