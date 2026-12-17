/**
 * The open questions of the `ask_user` tool, in a panel above the chat input: one question at a
 * time, with a tab for each question, numbered choices, and **Other** with a text field.
 *
 * Keyboard: ↑ and ↓ move between the choices, 1 to 5 pick a choice, Space checks a box, ← and →
 * go to the previous or next question, and Enter goes to the next question or sends the answers.
 * The panel stays off after the send, until the tool result ends the question.
 */
import { ArrowRight, Check, ChevronLeft, MessageCircleQuestion, Timer } from 'lucide-react';

import { useEffect, useRef, useState } from 'react';

import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

import {
  ASK_USER_LIMITS,
  type AskUserAnswer,
  type AskUserRequest,
  answersFit,
} from '../../utils/askUser';

const OTHER = '__other__';

interface Choice {
  selected: string[];
  otherOn: boolean;
  other: string;
}

const toAnswer = ({ selected, otherOn, other }: Choice): AskUserAnswer => ({
  selected,
  ...(otherOn && other.trim() && { other: other.trim() }),
});

async function sendAnswer(requestId: string, answers: AskUserAnswer[]): Promise<void> {
  const response = await fetch('/api/ask-user/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, answers }),
  });
  if (response.ok) return;
  const body: unknown = await response.json().catch(() => undefined);
  const error = (body as { error?: unknown } | undefined)?.error;
  throw new Error(typeof error === 'string' ? error : `HTTP ${response.status}`);
}

/**
 * One choice. A checked row gets a tinted fill and a border in the primary color. The focus gets
 * a ring, so "where I am" and "what I picked" look different. A check box is `sr-only` inside its
 * label, so the label shows the focus of the box.
 */
const rowClass =
  'flex w-full items-start gap-3 rounded-lg border border-transparent px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted/60 outline-none focus-visible:ring-2 focus-visible:ring-ring has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring data-[state=checked]:border-primary/40 data-[state=checked]:bg-primary/12 has-[:checked]:border-primary/40 has-[:checked]:bg-primary/12 pointer-coarse:min-h-11';

/** The key to press, as a small key cap */
const Key = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-b-2 bg-muted px-1 font-sans text-[10px] leading-4 text-foreground">
    {children}
  </kbd>
);

/**
 * The badge and the words of one choice. The badge shows the number key; a checked choice shows a
 * check in a filled badge (round for one choice, square for several).
 */
function RowText({
  n,
  label,
  description,
  checked,
  multi,
}: {
  n: number;
  label: string;
  description?: string;
  checked: boolean;
  multi: boolean;
}) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          'mt-px grid size-5 shrink-0 place-items-center border text-[11px] tabular-nums transition-colors',
          multi ? 'rounded-md' : 'rounded-full',
          checked
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-background text-muted-foreground'
        )}
      >
        {checked ? <Check className="size-3.5" strokeWidth={3} /> : n}
      </span>
      <span className="min-w-0">
        <span className={cn('text-foreground', checked && 'font-medium')}>{label}</span>
        {description && <span className="block text-muted-foreground">{description}</span>}
      </span>
    </>
  );
}

/** Whole seconds until `expiresAt`, updated each second; undefined when there is no deadline */
function useSecondsLeft(expiresAt?: number): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === undefined) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      // The clock stops at 0:00
      if (t >= expiresAt) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return expiresAt === undefined ? undefined : Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

/**
 * The time left to answer. The clock is hidden from screen readers, so they do not hear a change
 * each second; they read the minutes left instead. The last minute shows in the warning color.
 */
function TimeLeft({ seconds }: { seconds: number }) {
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const minutes = Math.ceil(seconds / 60);
  const spoken =
    seconds === 0
      ? 'No time'
      : seconds < 60
        ? 'Less than 1 minute'
        : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  return (
    <span
      className={cn(
        'flex items-center gap-1 tabular-nums',
        seconds <= 60 ? 'font-medium text-status-warn' : 'text-muted-foreground'
      )}
    >
      <Timer aria-hidden className="size-3.5" />
      <span aria-hidden>{clock}</span>
      <span className="sr-only">{spoken} left to answer</span>
    </span>
  );
}

export function AskUserPanel({ request }: { request: AskUserRequest }) {
  const { questions } = request;
  const [choices, setChoices] = useState<Choice[]>(() =>
    questions.map(() => ({ selected: [], otherOn: false, other: '' }))
  );
  const [step, setStep] = useState(0);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const secondsLeft = useSecondsLeft(request.expiresAt);
  const listRef = useRef<HTMLDivElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);

  const question = questions[step];
  const choice = choices[step];
  const multi = question.multiSelect;
  const last = step === questions.length - 1;
  const isDone = (i: number) => answersFit([questions[i]], [toAnswer(choices[i])]);

  // The focus goes to the checked choice, else the first one, when the panel or the step opens
  useEffect(() => {
    const list = listRef.current;
    const target =
      list?.querySelector<HTMLElement>('[data-state="checked"], input:checked') ??
      list?.querySelector<HTMLElement>('[role="radio"], input[type="checkbox"]');
    target?.focus();
  }, [step]);

  const update = (next: Partial<Choice>) =>
    setChoices((all) => all.map((c, i) => (i === step ? { ...c, ...next } : c)));

  const pick = (value: string) => {
    setError(null);
    if (value === OTHER) {
      update(multi ? { otherOn: !choice.otherOn } : { selected: [], otherOn: true });
      // Only a check of Other moves the focus to its text field
      if (!multi || !choice.otherOn) otherRef.current?.focus();
    } else if (multi) {
      const on = choice.selected.includes(value);
      update({
        selected: on ? choice.selected.filter((l) => l !== value) : [...choice.selected, value],
      });
    } else {
      update({ selected: [value], otherOn: false });
    }
  };

  const go = (to: number) => {
    setError(null);
    setStep(Math.max(0, Math.min(questions.length - 1, to)));
  };

  const next = async () => {
    if (!isDone(step)) {
      setError('Pick an answer, or type your own.');
      return;
    }
    if (!last) return go(step + 1);
    const answers = choices.map(toAnswer);
    const open = questions.findIndex((_, i) => !isDone(i));
    if (open >= 0 || !answersFit(questions, answers)) {
      go(Math.max(open, 0));
      setError('Answer this question first.');
      return;
    }
    setState('sending');
    setError(null);
    try {
      await sendAnswer(request.requestId, answers);
      setState('sent');
    } catch (err) {
      setError(`Your answer was not sent: ${err instanceof Error ? err.message : 'Try again'}`);
      setState('idle');
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (state !== 'idle') return;
    // Enter on Back, a tab, or Submit does what that button does
    const plainButton = e.target instanceof HTMLButtonElement && e.target.role !== 'radio';
    if (plainButton && e.key === 'Enter') return;
    const inText = e.target instanceof HTMLInputElement && e.target.type === 'text';
    if (e.key === 'Enter') {
      e.preventDefault();
      void next();
    } else if (!inText && /^[1-9]$/.test(e.key)) {
      const options = [...question.options.map((o) => o.label), OTHER];
      const value = options[Number(e.key) - 1];
      if (value) {
        e.preventDefault();
        pick(value);
      }
    } else if (multi && !inText && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      // The radio group moves its own focus; the checkboxes need it here
      const boxes = [
        ...(listRef.current?.querySelectorAll<HTMLElement>('input[type="checkbox"]') ?? []),
      ];
      const at = boxes.indexOf(e.target as HTMLElement);
      if (at >= 0) {
        e.preventDefault();
        boxes[Math.max(0, Math.min(boxes.length - 1, at + (e.key === 'ArrowUp' ? -1 : 1)))].focus();
      }
    } else if (!inText && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      go(step + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  };

  const otherNumber = question.options.length + 1;
  const otherRow = (
    <div className="flex items-center gap-2">
      {multi ? (
        <label className={cn(rowClass, 'w-auto shrink-0')}>
          <input
            type="checkbox"
            checked={choice.otherOn}
            onChange={() => pick(OTHER)}
            className="sr-only"
          />
          <RowText n={otherNumber} label="Other" checked={choice.otherOn} multi />
        </label>
      ) : (
        <RadioGroupPrimitive.Item value={OTHER} className={cn(rowClass, 'w-auto shrink-0')}>
          <RowText n={otherNumber} label="Other" checked={choice.otherOn} multi={false} />
        </RadioGroupPrimitive.Item>
      )}
      <Input
        ref={otherRef}
        aria-label={`Other answer: ${question.header}`}
        placeholder="Type something"
        maxLength={ASK_USER_LIMITS.other}
        value={choice.other}
        // Typing picks Other; for one choice it also clears the other choices
        onChange={(e) =>
          update({
            selected: multi ? choice.selected : [],
            otherOn: true,
            other: e.target.value,
          })
        }
        className="h-9 rounded-lg text-sm"
      />
    </div>
  );

  return (
    <section
      aria-label="Questions from the model"
      // 1 rem narrower than the chat input on each side, with a deep shadow: a layer above the
      // input, not a second input. Full width on a phone.
      className="mx-auto mb-2 w-full rounded-2xl border bg-card p-3 text-card-foreground shadow-xl shadow-black/10 sm:w-[calc(min(100%,48rem)-2rem)] dark:shadow-black/40"
      onKeyDown={onKeyDown}
    >
      <div className="mb-3 flex items-center gap-2">
        <span
          aria-hidden
          className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/12 text-primary"
        >
          <MessageCircleQuestion className="size-3.5" />
        </span>
        {questions.length > 1 ? (
          <nav aria-label="Questions" className="flex flex-wrap gap-1">
            {questions.map((q, i) => (
              <button
                key={i}
                type="button"
                aria-current={i === step ? 'step' : undefined}
                // The name starts with the visible header (WCAG label in name)
                aria-label={isDone(i) ? `${q.header}, answered` : undefined}
                onClick={() => go(i)}
                className={cn(
                  'flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                  i === step
                    ? 'border-primary/40 bg-primary/12 font-medium text-foreground'
                    : 'border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                )}
              >
                {isDone(i) && <Check className="size-3 text-primary" strokeWidth={3} aria-hidden />}
                {q.header}
              </button>
            ))}
          </nav>
        ) : (
          <span className="text-xs font-medium text-muted-foreground">{question.header}</span>
        )}
        <span className="ml-auto flex items-center gap-3 text-xs">
          {questions.length > 1 && (
            <span className="tabular-nums text-muted-foreground">
              {step + 1} of {questions.length}
            </span>
          )}
          {secondsLeft !== undefined && state === 'idle' && <TimeLeft seconds={secondsLeft} />}
        </span>
      </div>
      <fieldset disabled={state !== 'idle'} className="space-y-2">
        <legend className="mb-2 px-0.5 text-sm font-medium text-foreground">
          {question.question}
          {multi && <span className="font-normal text-muted-foreground"> (pick one or more)</span>}
        </legend>
        <div ref={listRef}>
          {multi ? (
            <div className="space-y-1">
              {question.options.map((option, i) => (
                <label key={option.label} className={rowClass}>
                  <input
                    type="checkbox"
                    checked={choice.selected.includes(option.label)}
                    onChange={() => pick(option.label)}
                    className="sr-only"
                  />
                  <RowText
                    n={i + 1}
                    label={option.label}
                    description={option.description}
                    checked={choice.selected.includes(option.label)}
                    multi
                  />
                </label>
              ))}
              {otherRow}
            </div>
          ) : (
            <RadioGroupPrimitive.Root
              aria-label={question.question}
              orientation="vertical"
              value={choice.otherOn ? OTHER : (choice.selected[0] ?? '')}
              onValueChange={pick}
              className="space-y-1"
            >
              {question.options.map((option, i) => (
                <RadioGroupPrimitive.Item
                  key={option.label}
                  value={option.label}
                  className={rowClass}
                >
                  <RowText
                    n={i + 1}
                    label={option.label}
                    description={option.description}
                    checked={!choice.otherOn && choice.selected[0] === option.label}
                    multi={false}
                  />
                </RadioGroupPrimitive.Item>
              ))}
              {otherRow}
            </RadioGroupPrimitive.Root>
          )}
        </div>
        <div className="flex items-center gap-2 border-t pt-3">
          <p className="mr-auto hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
            <Key>↑</Key>
            <Key>↓</Key> choose <span aria-hidden>·</span> <Key>Enter</Key> {last ? 'send' : 'next'}
            {questions.length > 1 && (
              <>
                {' '}
                <span aria-hidden>·</span> <Key>←</Key>
                <Key>→</Key> questions
              </>
            )}
          </p>
          {step > 0 && (
            <Button
              type="button"
              variant="ghost"
              aria-label="Back"
              onClick={() => go(step - 1)}
              className="size-11 rounded-full p-0 text-muted-foreground md:size-8"
            >
              <ChevronLeft aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            onClick={() => void next()}
            className="h-11 gap-1.5 rounded-full pr-3 pl-4 md:h-8"
          >
            {last ? 'Submit' : 'Next'}
            {last ? <Check aria-hidden strokeWidth={3} /> : <ArrowRight aria-hidden />}
          </Button>
        </div>
      </fieldset>
      {state === 'sending' && (
        <p className="mt-2 text-xs text-muted-foreground">Sending your answer…</p>
      )}
      {state === 'sent' && (
        <p className="mt-2 text-xs text-muted-foreground">Answer sent. Waiting for the model…</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
