/**
 * Retro Economy: Redux economy changes.
 *
 * - event_robux_grant: audit log for every Robux award made by staff (the only way Robux enter the economy).
 * - place_visit_reward: one row per (place, visitor, UTC day). The unique index makes the creator Tix reward
 *   idempotent, so concurrent joins or retried game-server reports can never double pay.
 * - Closes the Tix/Robux currency exchange: every open order is refunded to its owner and closed.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async (knex) => {
    await knex.schema.createTable('event_robux_grant', (t) => {
        t.bigIncrements('id').notNullable().unsigned();
        // every recipient of the same "Grant" click shares a batch id
        t.uuid('batch_id').notNullable();
        t.string('event_name', 100).notNullable();
        t.string('reason', 500).notNullable();
        t.bigInteger('user_id').notNullable().unsigned(); // recipient
        t.bigInteger('actor_user_id').notNullable().unsigned(); // staff member who made the grant
        t.bigInteger('amount').notNullable().unsigned();
        t.dateTime('created_at').notNullable().defaultTo(knex.fn.now());

        t.index(['batch_id']);
        t.index(['user_id']);
        t.index(['created_at']);
    });

    await knex.schema.createTable('place_visit_reward', (t) => {
        t.bigInteger('place_id').notNullable().unsigned();
        t.bigInteger('visitor_user_id').notNullable().unsigned();
        t.date('visit_day').notNullable();
        t.dateTime('created_at').notNullable().defaultTo(knex.fn.now());

        t.unique(['place_id', 'visitor_user_id', 'visit_day']);
        t.index(['created_at']);
    });

    // Refund and close every open currency exchange order. Source currency 1 = Robux, 2 = Tix.
    await knex.raw(`
        WITH open_orders AS (
            UPDATE trade_currency_order
            SET is_closed = true, closed_at = now(), updated_at = now()
            WHERE NOT is_closed AND balance > 0
            RETURNING user_id, source_currency, balance
        ), totals AS (
            SELECT user_id,
                   SUM(CASE WHEN source_currency = 1 THEN balance ELSE 0 END) AS robux,
                   SUM(CASE WHEN source_currency = 2 THEN balance ELSE 0 END) AS tix
            FROM open_orders
            GROUP BY user_id
        )
        UPDATE user_economy ue
        SET balance_robux = ue.balance_robux + totals.robux,
            balance_tickets = ue.balance_tickets + totals.tix
        FROM totals
        WHERE ue.user_id = totals.user_id
    `);
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async (knex) => {
    // The exchange refund is intentionally not reversed: the currency now belongs to the users again.
    await knex.schema.dropTable('place_visit_reward');
    await knex.schema.dropTable('event_robux_grant');
};
