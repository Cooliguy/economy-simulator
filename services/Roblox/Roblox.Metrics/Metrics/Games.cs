using InfluxDB.Client.Api.Domain;
using InfluxDB.Client.Writes;

namespace Roblox.Metrics;

public static class GameMetrics
{
    public static void ReportFloodCheckForVoteShort(long userId, long placeId)
    {
         RobloxInfluxDb.WritePointInBackground(PointData
            .Measurement("FloodCheckForGameVoteShort")
            .Field("placeId", placeId)
            .Field("userId", userId)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }
    
    public static void ReportFloodCheckForVoteLong(long userId, long placeId)
    {
        RobloxInfluxDb.WritePointInBackground(PointData
            .Measurement("FloodCheckForGameVoteLong")
            .Field("placeId", placeId)
            .Field("userId", userId)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }

    public static void ReportFloodCheckForAsset(long placeId)
    {
        RobloxInfluxDb.WritePointInBackground(PointData
            .Measurement("FloodCheckForGameVoteAsset")
            .Field("placeId", placeId)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }
    
    public static async Task ReportGameJoinAttempt(long placeId)
    {
        await RobloxInfluxDb.WritePointAsync(PointData
            .Measurement("GameJoin_Attempt")
            .Field("placeId", placeId)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }
    
    public static async Task ReportGameJoinPlaceLauncherReturned(long placeId)
    {
        await RobloxInfluxDb.WritePointAsync(PointData
            .Measurement("GameJoin_PlaceLauncherSuccess")
            .Field("placeId", placeId)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }
    
    public static async Task ReportGameJoinSuccess(long placeId)
    {
        await RobloxInfluxDb.WritePointAsync(PointData
            .Measurement("GameJoin_Success")
            .Field("placeId", placeId)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }

    public static async Task ReportRccAuthorizationFailure(string rawUrl, string ipHash)
    {
        // Retro Economy: Redux privacy policy - only the keyed IP hash is recorded, never the raw IP. Game
        // servers can still be told apart (each server has a stable hash).
        await RobloxInfluxDb.WritePointAsync(PointData
            .Measurement("RccAuthorizationFailure")
            .Field("url", rawUrl)
            .Field("ipHash", ipHash)
            // .Field("providedAuthorization", providedAuthorization)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns)
        );
    }

    public static void ReportTicketErrorUserIdNotMatchingTicket(long ticketUserId, long providedUserId)
    {
        // The raw join ticket is a bearer credential, so it is not recorded.
        RobloxInfluxDb.WritePointInBackground(PointData
                .Measurement("TicketErrorUserIdNotMatchingTicket")
                .Field("ticketUserId", ticketUserId)
                .Field("providedUserId", providedUserId)
                .Timestamp(DateTime.UtcNow, WritePrecision.Ns)
            // .Field("providedAuthorization", providedAuthorization)
        );
    }
    
    public static void ReportTimeToGetGameServerInfo(string serverIp, string serverPort, long durationInMs)
    {
        RobloxInfluxDb.WritePointInBackground(PointData
            .Measurement("TimeToGetGameServerInfo")
            .Field("serverIp", serverIp)
            .Field("serverPort", serverPort)
            .Field("durationInMilliseconds", durationInMs)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }
    
    public static void ReportTimeToStartGameServer(string serverIp, string serverPort, long durationInMs)
    {
        RobloxInfluxDb.WritePointInBackground(PointData
            .Measurement("TimeToStartGameServer")
            .Field("serverIp", serverIp)
            .Field("serverPort", serverPort)
            .Field("durationInMilliseconds", durationInMs)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }
    
    public static void ReportServerShutdownWithoutDatabaseEntry(string serverIp, long placeId)
    {
        RobloxInfluxDb.WritePointInBackground(PointData
            .Measurement("ServerShutdownWithoutDatabaseEntry")
            .Field("serverIp", serverIp)
            .Field("placeId", placeId)
            .Timestamp(DateTime.UtcNow, WritePrecision.Ns));
    }

}