/**
 * The open questions of the `ask_user` tool, in a panel above the chat input: one question at a
 * time, with a tab for each question, numbered choices, and **Other** with a text field.
 *
 * Keyboard: ↑ and ↓ move between the choices, 1 to 5 pick a choice, Space checks a box, ← and →
 * go to the previous or next question, and Enter goes to the next question or sends the answers.
 * The panel stays off after the send, until the tool result ends the question.
 */
import { Check } from 'lucide-react';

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

const rowClass =
  'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring data-[state=checked]:bg-muted has-[:checked]:bg-muted pointer-coarse:min-h-11';

/** The number and the words of one choice */
function RowText({ n, label, description }: { n: number; label: string; description?: string }) {
  return (
    <>
      <span aria-hidden className="w-4 shrink-0 tabular-nums text-muted-foreground">
        {n}.
      </span>
      <span className="min-w-0">
        <span className="text-foreground">{label}</span>
        {description && <span className="block text-muted-foreground">{description}</span>}
      </span>
    </>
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
      otherRef.current?.focus();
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
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <RowText n={otherNumber} label="Other" />
        </label>
      ) : (
        <RadioGroupPrimitive.Item value={OTHER} className={cn(rowClass, 'w-auto shrink-0')}>
          <RowText n={otherNumber} label="Other" />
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
        className="h-8 text-sm"
      />
    </div>
  );

  return (
    <section
      aria-label="Questions from the model"
      className="mx-auto mb-2 w-full max-w-3xl rounded-xl border bg-card p-3 text-card-foreground shadow-sm"
      onKeyDown={onKeyDown}
    >
      {questions.length > 1 && (
        <nav aria-label="Questions" className="mb-2 flex flex-wrap gap-1">
          {questions.map((q, i) => (
            <button
              key={i}
              type="button"
              aria-current={i === step ? 'step' : undefined}
              // The name starts with the visible header (WCAG label in name)
              aria-label={isDone(i) ? `${q.header}, answered` : undefined}
              onClick={() => go(i)}
              className={cn(
                'flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11',
                i === step && 'bg-muted font-medium text-foreground'
              )}
            >
              {isDone(i) && <Check className="size-3" aria-hidden />}
              {q.header}
            </button>
          ))}
        </nav>
      )}
      <fieldset disabled={state !== 'idle'} className="space-y-2">
        <legend className="mb-2 text-sm font-medium text-foreground">
          {questions.length === 1 && (
            <span className="mr-1 text-muted-foreground">{question.header} ·</span>
          )}
          {question.question}
          {multi && <span className="font-normal text-muted-foreground"> (pick one or more)</span>}
        </legend>
        <div ref={listRef}>
          {multi ? (
            <div className="space-y-0.5">
              {question.options.map((option, i) => (
                <label key={option.label} className={rowClass}>
                  <input
                    type="checkbox"
                    checked={choice.selected.includes(option.label)}
                    onChange={() => pick(option.label)}
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                  />
                  <RowText n={i + 1} label={option.label} description={option.description} />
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
              className="space-y-0.5"
            >
              {question.options.map((option, i) => (
                <RadioGroupPrimitive.Item
                  key={option.label}
                  value={option.label}
                  className={rowClass}
                >
                  <RowText n={i + 1} label={option.label} description={option.description} />
                </RadioGroupPrimitive.Item>
              ))}
              {otherRow}
            </RadioGroupPrimitive.Root>
          )}
        </div>
        <div className="flex items-center gap-2 pt-1">
          <p className="mr-auto hidden text-xs text-muted-foreground sm:block">
            ↑↓ choose · Enter {last ? 'send' : 'next'}
            {questions.length > 1 && ' · ←→ questions'}
          </p>
          {step > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={() => go(step - 1)}>
              Back
            </Button>
          )}
          <Button type="button" size="sm" onClick={() => void next()}>
            {last ? 'Submit' : 'Next'}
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
