export const pattern = /\/\/ eslint-disable|@ts-ignore/u;
export const message = "it.skip( is text, // @ts-ignore is text";
export const template = `{ skip: true } and c8 ignore`;
