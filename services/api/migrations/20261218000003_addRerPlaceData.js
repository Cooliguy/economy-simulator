/**
 * RE:R saved data: what place scripts keep between games through store.get / store.set / store.increment.
 * One row per (place, key). Values are JSON text, at most 64 KB (checked by the website).
 * @param {import('knex')} knex
 */
exports.up = async (knex) => {
    await knex.schema.createTable('rer_place_data', (t) => {
        t.bigInteger('place_id').notNullable().unsigned();
        t.string('key', 100).notNullable();
        t.text('value').notNullable();
        t.dateTime('updated_at').notNullable().defaultTo(knex.fn.now());
        t.primary(['place_id', 'key']);
    });
};

/**
 * @param {import('knex')} knex
 */
exports.down = async (knex) => {
    await knex.schema.dropTable('rer_place_data');
};
