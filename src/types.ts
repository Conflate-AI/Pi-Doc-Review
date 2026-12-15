/**
 * Shared types for pi-doc-review.
 */

/** Severity of an inline comment. */
export type Severity = "blocker" | "suggestion" | "question";

/** A single anchored inline comment from the review UI. */
export interface Comment {
	id: string;
	severity: Severity;
	/** 1-based source line the selection starts on. */
	lineStart: number;
	/** 1-based source line the selection ends on. */
	lineEnd: number;
	/** The text the user selected (as rendered — markdown markers stripped). */
	quotedText: string;
	/** The user's comment. */
	comment: string;
	/** Nearest preceding heading chain, e.g. "Architecture > Server". */
	section?: string;
}

/** What the user did in the review UI. */
export type ReviewAction = "submit" | "approve" | "cancel";

/** Body of POST /submit from the browser. */
export interface SubmitPayload {
	sessionId: string;
	token: string;
	action: ReviewAction;
	overallFeedback?: string;
	/** Answers keyed by focus question text. */
	focusAnswers?: Record<string, string>;
	comments?: Comment[];
}

/** Final state of one review session (what the tool promise resolves with). */
export interface ReviewOutcome {
	action: ReviewAction;
	overallFeedback?: string;
	focusAnswers?: Record<string, string>;
	comments?: Comment[];
	/** Hash of the doc content the reviewer saw (drift detection hint). */
	contentHash?: string;
}

/** Status line shown in the TUI while the review is open. */
export interface ReviewStatus {
	docTitle: string;
	url: string;
}
