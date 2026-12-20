// Retro Economy: Redux branding. Change the site name here; page titles and headings use these.
export const BRAND_NAME = 'Retro Economy: Redux';
export const BRAND_SHORT = 'RE:R';

/** "Catalog" -> "Catalog - Retro Economy: Redux" */
export const pageTitle = (page) => page ? `${page} - ${BRAND_NAME}` : BRAND_NAME;
