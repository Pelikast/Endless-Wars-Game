/** The shape of the changelog: English says the versions and their lines, the other languages must match. */
import type { en } from './en.js';

export type Version = keyof typeof en;

/** A mapped type over a type parameter keeps tuples tuples, so their length counts. */
type Translated<T> = { readonly [I in keyof T]: string };

/** Mapped over English: a version or a line missing (or one too many) in a language is a type error. */
export type Notes = { readonly [V in Version]: Translated<(typeof en)[V]> };
