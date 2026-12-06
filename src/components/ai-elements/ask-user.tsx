/**
 * The answers to the `ask_user` questions, as a read-only list. The tool line in the work row
 * shows it when you open the line. The open questions show in a panel above the chat input
 * (`AskUserPanel`).
 */
import type { AskUserResult } from '../../utils/askUser';

export function AskUserAnswers({ result }: { result: AskUserResult }) {
  if (!result.answered) return <p className="text-muted-foreground">{result.reason}</p>;
  return (
    <dl aria-label="Your answers" className="space-y-1.5">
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
