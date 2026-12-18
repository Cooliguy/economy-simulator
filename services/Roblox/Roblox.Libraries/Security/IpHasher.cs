using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace Roblox.Libraries.Security;

/// <summary>
/// One-way hashing of IP addresses (Retro Economy: Redux privacy policy). Raw IPs are never stored or displayed;
/// only these hashes are used, and only for rate limiting and alt detection.
/// </summary>
/// <remarks>
/// The hash is HMAC-SHA256 keyed with a server-side secret ("pepper") from configuration - i.e. a salted SHA-256
/// where the salt is secret and never stored next to the data. A plain salted SHA-256 is NOT enough for IPs: there
/// are only ~4 billion IPv4 addresses, so anyone holding the hashes and a stored salt could brute force every one
/// of them in seconds. With HMAC, the hashes are useless without the key, which lives only in appsettings.
/// IPv6 addresses are truncated to their /64 network first (one household/device usually owns a whole /64, and
/// the low 64 bits rotate for privacy), so rate limits can't be bypassed by cycling through one's own prefix.
/// </remarks>
public static class IpHasher
{
    private const string Version = "rer-ip-v2";
    public const int MinimumKeyLength = 32;
    private static byte[]? key;

    public static bool IsConfigured => key != null;

    public static void Configure(string? secret)
    {
        if (string.IsNullOrWhiteSpace(secret) || secret.Length < MinimumKeyLength)
            throw new ArgumentException($"The IP hash key must be at least {MinimumKeyLength} characters long");
        key = Encoding.UTF8.GetBytes(secret);
    }

    /// <summary>
    /// Canonical form of an IP for hashing: IPv4-mapped IPv6 becomes IPv4, IPv6 is reduced to its /64 prefix.
    /// Unparseable input is returned trimmed and lower-cased so it still hashes deterministically.
    /// </summary>
    public static string Normalize(string rawIp)
    {
        var value = (rawIp ?? string.Empty).Trim();
        if (!IPAddress.TryParse(value, out var address))
            return value.ToLowerInvariant();
        if (address.IsIPv4MappedToIPv6)
            address = address.MapToIPv4();
        if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var bytes = address.GetAddressBytes();
            for (var i = 8; i < 16; i++)
                bytes[i] = 0;
            address = new IPAddress(bytes);
        }
        return address.ToString();
    }

    /// <summary>
    /// Hash an IP address. The same IP and salt always produce the same hash on this server.
    /// </summary>
    /// <param name="rawIp">The requester's IP. It is never stored or logged by this method.</param>
    /// <param name="salt">Optional context salt (e.g. per-cookie), so hashes can't be correlated across features.</param>
    public static string Hash(string rawIp, string? salt = null)
    {
        if (key == null)
            throw new InvalidOperationException("IpHasher.Configure() has not been called (Privacy:IpHashKey)");
        using var hmac = new HMACSHA256(key);
        var message = Version + "|" + Normalize(rawIp) + "|" + (salt ?? string.Empty);
        return Convert.ToBase64String(hmac.ComputeHash(Encoding.UTF8.GetBytes(message)));
    }
}
