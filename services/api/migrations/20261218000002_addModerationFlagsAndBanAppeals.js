/**
 * RE:R moderation:
 *  - moderation_flag: automated systems (anti-cheat, text filter) flag accounts for human review instead of banning.
 *  - user_ban_appeal: banned users can appeal; staff accept (unban) or deny with a reply.
 * @param {import('knex')} knex
 */
exports.up = async (knex) => {
    await knex.schema.createTable('moderation_flag', (t) => {
        t.bigIncrements('id').notNullable().unsigned();
        t.bigInteger('user_id').notNullable().unsigned();
        // 1 = TextFilter, 2 = AntiCheat, 3 = UserReport, 4 = Other
        t.integer('source').notNullable();
        t.string('reason', 255).notNullable();
        // internal context for moderators (matched term, place id, ...). Never contains raw IPs.
        t.string('details', 4096).nullable().defaultTo(null);
        // 1 = Pending, 2 = Dismissed, 3 = Actioned
        t.integer('status').notNullable().defaultTo(1);
        t.bigInteger('reviewer_user_id').nullable().defaultTo(null).unsigned();
        t.string('review_note', 1024).nullable().defaultTo(null);
        t.dateTime('created_at').notNullable().defaultTo(knex.fn.now());
        t.dateTime('reviewed_at').nullable().defaultTo(null);
        t.index(['status', 'created_at']);
        t.index(['user_id']);
    });

    await knex.schema.createTable('user_ban_appeal', (t) => {
        t.bigIncrements('id').notNullable().unsigned();
        t.bigInteger('user_id').notNullable().unsigned();
        // the ban being appealed (user_ban.id). Bans are deleted on unban, so this is not a foreign key.
        t.bigInteger('ban_id').nullable().defaultTo(null).unsigned();
        // snapshot of the ban reason at appeal time, so the history stays readable after the ban is removed
        t.string('ban_reason', 255).nullable().defaultTo(null);
        t.string('message', 2000).notNullable();
        // 1 = Pending, 2 = Accepted (unbanned), 3 = Denied
        t.integer('status').notNullable().defaultTo(1);
        t.bigInteger('reviewer_user_id').nullable().defaultTo(null).unsigned();
        // shown to the user
        t.string('staff_response', 2000).nullable().defaultTo(null);
        t.dateTime('created_at').notNullable().defaultTo(knex.fn.now());
        t.dateTime('reviewed_at').nullable().defaultTo(null);
        t.index(['status', 'created_at']);
        t.index(['user_id']);
    });
    // At most one open appeal per user.
    await knex.raw('CREATE UNIQUE INDEX user_ban_appeal_one_pending ON user_ban_appeal (user_id) WHERE status = 1');
};

exports.down = async (knex) => {
    await knex.schema.dropTable('user_ban_appeal');
    await knex.schema.dropTable('moderation_flag');
};
