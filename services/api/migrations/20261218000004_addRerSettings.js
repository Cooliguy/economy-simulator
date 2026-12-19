/**
 * RE:R site settings the website keeps by itself, such as which place is the main map ("main_place_id").
 * @param {import('knex')} knex
 */
exports.up = async (knex) => {
    await knex.schema.createTable('rer_setting', (t) => {
        t.string('key', 100).notNullable().primary();
        t.text('value').notNullable();
        t.dateTime('updated_at').notNullable().defaultTo(knex.fn.now());
    });
};

/**
 * @param {import('knex')} knex
 */
exports.down = async (knex) => {
    await knex.schema.dropTable('rer_setting');
};
