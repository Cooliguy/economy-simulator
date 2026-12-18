using System.Net;

namespace Roblox.Services;

/// <summary>
/// Cloudflare's published address ranges (https://www.cloudflare.com/ips/). A request that comes from one of
/// these really passed through Cloudflare, which always sets cf-connecting-ip to the visitor's address, so the
/// header can be believed for it. Anyone connecting to the server directly could write the header themselves,
/// so it is ignored for them.
/// </summary>
public static class CloudflareAddresses
{
    private static readonly string[] Ranges =
    {
        "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
        "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
        "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
        "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
        "2a06:98c0::/29", "2c0f:f248::/32",
    };

    private static readonly (byte[] prefix, int bits)[] Parsed = Ranges.Select(r =>
    {
        var parts = r.Split('/');
        return (IPAddress.Parse(parts[0]).GetAddressBytes(), int.Parse(parts[1]));
    }).ToArray();

    /// <summary>True for Cloudflare's addresses, and for this machine itself (a Cloudflare Tunnel connects from there).</summary>
    public static bool IsTrustedProxy(IPAddress? address)
    {
        if (address == null) return false;
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (IPAddress.IsLoopback(address)) return true;
        var bytes = address.GetAddressBytes();
        foreach (var (prefix, bits) in Parsed)
        {
            if (prefix.Length != bytes.Length) continue;
            var full = bits / 8;
            var rest = bits % 8;
            var match = true;
            for (var i = 0; i < full && match; i++) match = bytes[i] == prefix[i];
            if (match && rest > 0)
            {
                var mask = (byte)(0xFF << (8 - rest));
                match = (bytes[full] & mask) == (prefix[full] & mask);
            }
            if (match) return true;
        }
        return false;
    }
}
