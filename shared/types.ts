export type Article = "der" | "die" | "das" | "plural";
export type Rating = "again" | "hard" | "good" | "easy";
export type QuizMode = "picture" | "german" | "article" | "typing";

export const RATINGS = ["again", "hard", "good", "easy"] as const satisfies readonly Rating[];
export const QUIZ_MODES = ["picture", "german", "article", "typing"] as const satisfies readonly QuizMode[];

export interface Word {
  id: number;
  category: string;
  article: Article;
  german: string;
  english: string;
  /** Words with the same key have pictures that can't be told apart. */
  picture: string;
  /** Wikimedia Commons page, or null for a drawing. */
  source: string | null;
}
export interface Category { id: string; german: string; english: string }
export interface Vocabulary { categories: Category[]; words: Word[] }

export interface User { id: number; email: string; name: string; dailyNew: number; timezone: string }

export interface StudyCard { wordId: number; isNew: boolean; next: Record<Rating, number> }
export interface StudyQueue { cards: StudyCard[]; dueCount: number; newCount: number }
export interface ReviewResult { wordId: number; dueAt: number; card: StudyCard }

export interface QuizQuestion { position: number; wordId: number | null; prompt: string; options: string[] | null }
export interface Quiz { id: string; mode: QuizMode; questions: QuizQuestion[] }
export interface QuizAnswer { correct: boolean; solution: string; wordId: number }

export interface Stats {
  dueCount: number;
  newCount: number;
  reviewedToday: number;
  streak: number;
  activity: { date: string; count: number }[];
  categories: { id: string; total: number; started: number; mastered: number }[];
  weakWords: { wordId: number; attempts: number; wrong: number }[];
}

export const withArticle = (w: Pick<Word, "article" | "german">) =>
  `${w.article === "plural" ? "die" : w.article} ${w.german}`;
