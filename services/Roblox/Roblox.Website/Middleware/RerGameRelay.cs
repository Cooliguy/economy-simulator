using System.Net.WebSockets;

namespace Roblox.Website.Middleware;

/// <summary>
/// Carries RE:R game connections through the website: the game app connects to
/// wss://(site)/rer/v1/play/(game port) and this passes every message to and from the game server on this machine
/// (ws://127.0.0.1:(game port)). Players then only need the site's own address and port, so games work behind
/// Cloudflare or a hosting panel that only forwards one port. Only the game ports (53640-53649) can be reached,
/// and the game server checks each player's join ticket itself.
/// </summary>
public static class RerGameRelay
{
    public const string PathPrefix = "/rer/v1/play";
    public const int FirstPort = 53640;
    public const int LastPort = 53649;
    private const int MaxMessageBytes = 1024 * 1024;

    public static void UseRerGameRelay(this IApplicationBuilder app)
    {
        app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(20) });
        app.Use(async (ctx, next) =>
        {
            if (!ctx.Request.Path.StartsWithSegments(PathPrefix, out var rest))
            {
                await next();
                return;
            }
            if (!ctx.WebSockets.IsWebSocketRequest || !int.TryParse(rest.Value?.Trim('/'), out var port) || port < FirstPort || port > LastPort)
            {
                ctx.Response.StatusCode = 400;
                return;
            }
            using var upstream = new ClientWebSocket();
            upstream.Options.KeepAliveInterval = TimeSpan.FromSeconds(20);
            try
            {
                using var connectTimeout = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
                connectTimeout.CancelAfter(TimeSpan.FromSeconds(10));
                await upstream.ConnectAsync(new Uri($"ws://127.0.0.1:{port}"), connectTimeout.Token);
            }
            catch (Exception)
            {
                ctx.Response.StatusCode = 502; // no game running on that port (yet)
                return;
            }
            using var player = await ctx.WebSockets.AcceptWebSocketAsync();
            using var done = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
            var a = Pump(player, upstream, done);
            var b = Pump(upstream, player, done);
            await Task.WhenAny(a, b);
            done.Cancel();
            await Task.WhenAll(a, b);
        });
    }

    /// <summary>Copy messages from one socket to the other until either side closes.</summary>
    private static async Task Pump(WebSocket from, WebSocket to, CancellationTokenSource done)
    {
        var buffer = new byte[64 * 1024];
        try
        {
            while (!done.IsCancellationRequested)
            {
                var size = 0;
                WebSocketReceiveResult result;
                do
                {
                    result = await from.ReceiveAsync(new ArraySegment<byte>(buffer, 0, buffer.Length), done.Token);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        if (to.State == WebSocketState.Open)
                            await to.CloseAsync(result.CloseStatus ?? WebSocketCloseStatus.NormalClosure, result.CloseStatusDescription, CancellationToken.None);
                        return;
                    }
                    size += result.Count;
                    if (size > MaxMessageBytes)
                    {
                        await to.CloseAsync(WebSocketCloseStatus.MessageTooBig, "message too big", CancellationToken.None);
                        return;
                    }
                    await to.SendAsync(new ArraySegment<byte>(buffer, 0, result.Count), result.MessageType, result.EndOfMessage, done.Token);
                } while (!result.EndOfMessage);
            }
        }
        catch (Exception)
        {
            // one side went away: close the other
            try
            {
                if (to.State == WebSocketState.Open)
                    await to.CloseAsync(WebSocketCloseStatus.EndpointUnavailable, "connection lost", CancellationToken.None);
            }
            catch (Exception)
            {
                // already gone
            }
        }
        finally
        {
            done.Cancel();
        }
    }
}
