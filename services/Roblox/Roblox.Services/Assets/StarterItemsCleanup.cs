using Dapper;
using Roblox.Models.Economy;
using CurrencyType = Roblox.Models.Economy.CurrencyType;

namespace Roblox.Services;

/// <summary>
/// Takes the old RE:R starter items back out (the shirts, pants, t-shirts, accessories, body parts, gear and
/// packages the site used to add by itself; the starter faces are not touched). Runs once: every item recorded as
/// "starter_item:..." is deleted with its picture, taken off everyone who owned or wore it, and buyers get back what
/// they paid. Avatars that wore one are drawn again.
/// </summary>
public class StarterItemsCleanupService : ServiceBase, IService
{
    private const string DoneKey = "starter_items_removed";

    public async Task<int> RemoveOldStarterItems()
    {
        var done = await db.QuerySingleOrDefaultAsync<string?>("SELECT value FROM rer_setting WHERE key = :k", new { k = DoneKey });
        if (done != null) return 0;

        var ids = (await db.QueryAsync<string>("SELECT value FROM rer_setting WHERE key LIKE 'starter_item:%'"))
            .Select(v => long.TryParse(v, out var id) ? id : 0).Where(id => id > 0).Distinct().ToList();
        // The pictures that shirts, pants and t-shirts point at (Image assets), unless something else uses them too.
        var pictures = (await db.QueryAsync<long>(
            @"SELECT DISTINCT v.content_id FROM asset_version v
              WHERE v.asset_id = ANY(:ids) AND v.content_id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM asset_version o WHERE o.content_id = v.content_id AND NOT (o.asset_id = ANY(:ids)))",
            new { ids })).ToList();

        var removed = 0;
        if (ids.Count > 0)
        {
            // Give buyers back what they paid (the owner's own copies cost nothing).
            var purchases = await db.QueryAsync<(long buyer, int currency, long amount)>(
                @"SELECT user_id_one, currency_type, amount FROM user_transaction
                  WHERE type = :purchase AND asset_id = ANY(:ids) AND amount > 0",
                new { purchase = (int)PurchaseType.Purchase, ids });
            using (var economy = ServiceProvider.GetOrCreate<EconomyService>(this))
            {
                foreach (var p in purchases)
                {
                    try
                    {
                        await economy.IncrementCurrency(Models.Assets.CreatorType.User, p.buyer, (CurrencyType)p.currency, p.amount);
                    }
                    catch (Exception e)
                    {
                        Console.WriteLine("[warning] could not refund user {0} for a starter item: {1}", p.buyer, e.Message);
                    }
                }
            }

            // Avatars wearing one of them are drawn again (RerGame.RedrawMissingAvatars picks them up).
            var wearers = (await db.QueryAsync<long>(
                "SELECT DISTINCT user_id FROM user_avatar_asset WHERE asset_id = ANY(:ids)", new { ids })).ToList();

            using var assets = ServiceProvider.GetOrCreate<AssetsService>(this);
            foreach (var id in ids.Concat(pictures))
            {
                try
                {
                    var exists = await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM asset WHERE id = :id", new { id });
                    if (exists != null)
                    {
                        await assets.DeleteAsset(id);
                        removed++;
                    }
                    // what DeleteAsset leaves behind
                    foreach (var sql in new[]
                             {
                                 "DELETE FROM asset_package WHERE asset_id = :id OR package_asset_id = :id",
                                 "DELETE FROM asset_favorite WHERE asset_id = :id",
                                 "DELETE FROM asset_vote WHERE asset_id = :id",
                                 "DELETE FROM asset_icon WHERE asset_id = :id",
                                 "DELETE FROM collectible_sale_logs WHERE asset_id = :id",
                             })
                        await db.ExecuteAsync(sql, new { id });
                }
                catch (Exception e)
                {
                    Console.WriteLine("[warning] could not remove old starter item {0}: {1}", id, e.Message);
                }
            }
            if (wearers.Count > 0)
                await db.ExecuteAsync("UPDATE user_avatar SET thumbnail_url = NULL, headshot_thumbnail_url = NULL WHERE user_id = ANY(:ids)",
                    new { ids = wearers });
        }

        await db.ExecuteAsync("DELETE FROM rer_setting WHERE key LIKE 'starter_item:%' OR key = 'starter_items_checked'");
        await db.ExecuteAsync("INSERT INTO rer_setting (key, value, updated_at) VALUES (:k, '1', now()) ON CONFLICT (key) DO NOTHING", new { k = DoneKey });
        if (removed > 0)
            Console.WriteLine("[info] removed {0} old starter items", removed);
        return removed;
    }

    public bool IsReusable() => false;
    public bool IsThreadSafe() => false;
}
