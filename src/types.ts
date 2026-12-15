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

/** How the agent claims it handled a previous-round comment. */
export type ResolutionStatus = "resolved" | "addressed-differently" | "carried-over";

/** Reviewer verdict on a previous-round comment. */
export type PreviousVerdict = "verified" | "reopened" | "unverified";

/** A comment from the previous round, re-anchored against the current doc. */
export interface PreviousComment {
	id: string;
	severity: Severity;
	quotedText: string;
	comment: string;
	section?: string;
	/** Present when the quoted text was re-located in the current doc. */
	lineStart?: number;
	lineEnd?: number;
	/** The agent's claim for this comment this round. */
	agentClaim?: { status: ResolutionStatus; note?: string };
}

/** One persisted review round (sidecar file contents). */
export interface ReviewRound {
	round: number;
	timestamp: string;
	docHash: string;
	overallFeedback?: string;
	focusAnswers?: Record<string, string>;
	comments: Comment[];
	/** Reconciliation of the round that preceded this one (rounds ≥ 2). */
	previousReconciliation?: Array<{
		id: string;
		severity: Severity;
		quotedText: string;
		comment: string;
		agentClaim?: { status: ResolutionStatus; note?: string };
		verdict: PreviousVerdict;
		/** Why the reviewer reopened it (reopened items). */
		reviewerNote?: string;
	}>;
}

/** Body of POST /submit from the browser. */
export interface SubmitPayload {
	sessionId: string;
	token: string;
	action: ReviewAction;
	overallFeedback?: string;
	/** Answers keyed by focus question text. */
	focusAnswers?: Record<string, string>;
	comments?: Comment[];
	/** Reviewer verdicts on previous-round comments (rounds ≥ 2). */
	previousVerdicts?: Record<string, "verified" | "reopened">;
	/** Reviewer's reason per reopened comment. */
	previousNotes?: Record<string, string>;
}

/** Final state of one review session (what the tool promise resolves with). */
export interface ReviewOutcome {
	action: ReviewAction;
	overallFeedback?: string;
	focusAnswers?: Record<string, string>;
	comments?: Comment[];
	/** Hash of the doc content the reviewer saw (drift detection hint). */
	contentHash?: string;
	/** Reviewer verdicts on previous-round comments (rounds ≥ 2). */
	previousVerdicts?: Record<string, "verified" | "reopened">;
	/** Reviewer's reason per reopened comment. */
	previousNotes?: Record<string, string>;
}

/** Status line shown in the TUI while the review is open. */
export interface ReviewStatus {
	docTitle: string;
	url: string;
}
