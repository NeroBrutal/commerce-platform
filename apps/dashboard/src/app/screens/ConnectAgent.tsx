import { Button, Choices, useDashboard, type Text } from '@commerce/ui';
import { Copy } from 'lucide-react';
import { AGENTS, agentNames, connectSteps, KEY_PLACEHOLDER, serverName, SIGNS_IN, type AgentId } from '../connect.js';

const text = {
  agent: { en: 'Agent', ar: 'الوكيل' },
  copy: { en: 'Copy', ar: 'نسخ' },
  copied: { en: 'Copied', ar: 'تم النسخ' },
  placeholder: {
    en: `In the steps below, put one of the keys in place of \`${KEY_PLACEHOLDER}\`.`,
    ar: `في الخطوات أدناه، ضع أحد المفاتيح مكان \`${KEY_PLACEHOLDER}\`.`,
  },
} satisfies Record<string, Text>;

export const isAgent = (value: string | null): value is AgentId => AGENTS.includes(value as AgentId);

/** A note in which words between backticks are code: a path or a flag, kept left to right inside Arabic. */
function Note({ text }: { text: string }) {
  return (
    <p>
      {text.split('`').map((part, index) =>
        index % 2 ? (
          <code key={index} dir="ltr">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </p>
  );
}

/** The steps for connecting one of the common agents, ready to copy, with the store's address and, when given, a key. */
export function ConnectAgent({
  address,
  agent,
  onAgent,
  agentKey,
}: {
  address: string;
  agent: AgentId;
  onAgent: (agent: AgentId) => void;
  agentKey?: string;
}) {
  const { say, store, notify } = useDashboard();
  // With a key just made, only the agents that take a key: those that sign in do not use one.
  const offered = agentKey ? AGENTS.filter((each) => !SIGNS_IN.includes(each)) : AGENTS;
  const shown = offered.includes(agent) ? agent : offered[0]!;
  const steps = connectSteps(shown, { address, name: serverName(store.slug), key: agentKey });
  const copy = (value: string) =>
    void navigator.clipboard.writeText(value).then(
      () => notify(say(text.copied)),
      () => undefined,
    );
  return (
    <div className="connect">
      <Choices
        label={say(text.agent)}
        value={shown}
        options={offered.map((each) => ({ value: each, label: agentNames[each] }))}
        onChange={onAgent}
      />
      {agentKey || SIGNS_IN.includes(shown) ? null : (
        <div className="soft">
          <Note text={say(text.placeholder)} />
        </div>
      )}
      <ol className="connect-steps">
        {steps.map((step) => (
          <li key={step.code}>
            <div className="connect-step-head">
              <Note text={say(step.note)} />
              <Button onClick={() => copy(step.code)}>
                <Copy aria-hidden size={16} />
                {say(text.copy)}
              </Button>
            </div>
            <pre dir="ltr" tabIndex={0}>
              {step.code}
            </pre>
          </li>
        ))}
      </ol>
    </div>
  );
}
