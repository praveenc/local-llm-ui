/**
 * The questions of the `ask_user` tool, under its line in the work row.
 *
 * Open: one group for each question, with radio buttons for one choice or check boxes for
 * several, an **Other** choice with a text field, and **Submit**. The answer goes to the server;
 * the form stays off until the tool result ends the question. After that, and in a stored chat,
 * the answers show as a read-only list.
 */
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

import {
  ASK_USER_LIMITS,
  type AskUserAnswer,
  type AskUserQuestion,
  type AskUserRequest,
  type AskUserResult,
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

/** The control of one option: a radio button or a check box, with its label */
function OptionRow({
  id,
  multi,
  value,
  checked,
  onCheckedChange,
  children,
}: {
  id: string;
  multi: boolean;
  value: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 pointer-coarse:min-h-11">
      {multi ? (
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onCheckedChange(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
        />
      ) : (
        <RadioGroupItem id={id} value={value} className="mt-0.5 shrink-0" />
      )}
      <Label htmlFor={id} className="text-xs font-normal leading-snug">
        {children}
      </Label>
    </div>
  );
}

function QuestionGroup({
  question,
  choice,
  onChange,
}: {
  question: AskUserQuestion;
  choice: Choice;
  onChange: (choice: Choice) => void;
}) {
  const id = useId();
  const multi = question.multiSelect;
  const options = (
    <>
      {question.options.map((option, i) => (
        <OptionRow
          key={option.label}
          id={`${id}-${i}`}
          multi={multi}
          value={option.label}
          checked={choice.selected.includes(option.label)}
          onCheckedChange={(on) =>
            onChange({
              ...choice,
              selected: on
                ? [...choice.selected, option.label]
                : choice.selected.filter((l) => l !== option.label),
            })
          }
        >
          <span className="text-foreground">{option.label}</span>
          {option.description && (
            <span className="block text-muted-foreground">{option.description}</span>
          )}
        </OptionRow>
      ))}
      <OptionRow
        id={`${id}-other`}
        multi={multi}
        value={OTHER}
        checked={choice.otherOn}
        onCheckedChange={(on) => onChange({ ...choice, otherOn: on })}
      >
        <span className="text-foreground">Other</span>
      </OptionRow>
    </>
  );

  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-foreground">
        <span className="font-medium">{question.header}</span>
        <span className="block">{question.question}</span>
      </legend>
      {multi ? (
        options
      ) : (
        <RadioGroup
          aria-label={question.header}
          value={choice.otherOn ? OTHER : (choice.selected[0] ?? '')}
          onValueChange={(v) =>
            onChange(
              v === OTHER
                ? { ...choice, selected: [], otherOn: true }
                : { ...choice, selected: [v], otherOn: false }
            )
          }
          className="gap-1.5"
        >
          {options}
        </RadioGroup>
      )}
      <Input
        aria-label={`Other answer: ${question.header}`}
        placeholder="Type your own answer"
        maxLength={ASK_USER_LIMITS.other}
        value={choice.other}
        // Typing picks Other; for one choice it also clears the other options
        onChange={(e) =>
          onChange({
            selected: multi ? choice.selected : [],
            otherOn: true,
            other: e.target.value,
          })
        }
        className="h-8 text-xs"
      />
    </fieldset>
  );
}

function AskUserForm({ request }: { request: AskUserRequest }) {
  const [choices, setChoices] = useState<Choice[]>(() =>
    request.questions.map(() => ({ selected: [], otherOn: false, other: '' }))
  );
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const answers = choices.map(toAnswer);
    if (!answersFit(request.questions, answers)) {
      setError('Answer each question. For Other, type your answer.');
      return;
    }
    setState('sending');
    setError(null);
    try {
      await sendAnswer(request.requestId, answers);
      // Stays off: the question ends when the tool result comes in the reply's stream
      setState('sent');
    } catch (err) {
      setError(`Your answer was not sent: ${err instanceof Error ? err.message : 'Try again'}`);
      setState('idle');
    }
  };

  return (
    <form
      aria-label="Questions from the model"
      className="space-y-3 pb-2 pl-6 pr-1 pt-1"
      onSubmit={(e) => void submit(e)}
    >
      <fieldset disabled={state !== 'idle'} className="space-y-3">
        {request.questions.map((question, i) => (
          <QuestionGroup
            key={i}
            question={question}
            choice={choices[i]}
            onChange={(choice) => setChoices((all) => all.map((c, j) => (j === i ? choice : c)))}
          />
        ))}
        <Button
          type="submit"
          size="sm"
          className="h-auto min-h-9 px-3 pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Submit
        </Button>
      </fieldset>
      {state === 'sending' && <p className="text-muted-foreground">Sending your answer…</p>}
      {state === 'sent' && (
        <p className="text-muted-foreground">Answer sent. Waiting for the model…</p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

/** The answers as a read-only list */
function AskUserAnswers({ result }: { result: AskUserResult }) {
  if (!result.answered) {
    return (
      <p className="pb-1 pl-6 text-muted-foreground">Questions from the model: not answered</p>
    );
  }
  return (
    <dl aria-label="Your answers" className="space-y-1.5 pb-1 pl-6">
      {result.answers.map((a, i) => (
        <div key={i}>
          <dt className="text-muted-foreground">
            <span className="font-medium text-foreground">{a.header}</span> · {a.question}
          </dt>
          <dd className="text-foreground">
            {[...a.selected, ...(a.other ? [a.other] : [])].join(', ')}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The open form, else the answers */
export function AskUser({ request, result }: { request?: AskUserRequest; result?: AskUserResult }) {
  if (request) return <AskUserForm key={request.requestId} request={request} />;
  return result ? <AskUserAnswers result={result} /> : null;
}
