/** One message in all four languages. Type-enforced so no language can be forgotten. */
export interface T {
  ru: string;
  kk: string;
  en: string;
  zh: string;
}
export interface MessageTree {
  [key: string]: T | MessageTree;
}
