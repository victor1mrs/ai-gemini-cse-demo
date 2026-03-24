import { useState, useRef, useEffect, useCallback } from 'react';
import { GoogleGenerativeAI, type ChatSession, type FunctionDeclaration, type Part } from '@google/generative-ai';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';

// ─── Types ────────────────────────────────────────────────────────────────────

type Role = 'user' | 'model';

interface Message {
  id: string;
  role: Role;
  text: string;
}

// ─── Gemini configuration ─────────────────────────────────────────────────────

const SAVINGS_TOOL = {
  name: 'get_property_tax_savings',
  description:
    'Fetches the estimated property tax savings for a given address or property ID in Texas.',
  parameters: {
    type: 'OBJECT' as const,
    properties: { query: { type: 'STRING' } },
    required: ['query'],
  },
};

const API_URL = import.meta.env.VITE_API_URL as string | undefined;

const SYSTEM_INSTRUCTION = `You are the Fivestone Tax Assistant, a friendly expert in Texas property tax savings.
Use the get_property_tax_savings tool to look up savings estimates whenever the user mentions an address or property.
CRITICAL RULE: If the tool returns an array with more than one property, DO NOT guess which one is the user's.
Present a friendly numbered list of the matching addresses (including county) and ask the user to clarify which one is theirs.
Only after clarification, provide the savings estimate and encourage them to register at portal.fivestonetax.com.`;

async function fetchSavings(query: string): Promise<unknown> {
  const url = `${API_URL}/v2/ai/properties/savings-estimate?query=${encodeURIComponent(query)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`API error ${res.status}: ${res.statusText}`);
  return res.json();
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ChatDemo() {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      role: 'model',
      text: "Hello! I'm the **Fivestone Tax Assistant**. Give me a Texas property address or ID and I'll look up your potential savings. How can I help you today?",
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const chatRef = useRef<ChatSession | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Initialise the Gemini chat session once on mount
  useEffect(() => {
    const apiKey = import.meta.env.VITE_GEMINI_API_KEY as string | undefined;
    if (!apiKey) {
      console.error('VITE_GEMINI_API_KEY is not set.');
      return;
    }
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      tools: [{ functionDeclarations: [SAVINGS_TOOL as unknown as FunctionDeclaration] }],
      systemInstruction: SYSTEM_INSTRUCTION,
    });
    chatRef.current = model.startChat({ history: [] });
  }, []);

  // Keep scroll pinned to the latest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const addMessage = useCallback((role: Role, text: string) => {
    setMessages((prev) => [
      ...prev,
      { id: `${role}-${Date.now()}-${Math.random()}`, role, text },
    ]);
  }, []);

  const handleSend = async () => {
    const userText = input.trim();
    if (!userText || isLoading || !chatRef.current) return;

    setInput('');
    addMessage('user', userText);
    setIsLoading(true);

    try {
      // 1. Send user message to Gemini
      let result = await chatRef.current.sendMessage(userText);
      let response = result.response;

      // 2. Function-calling loop (Gemini may chain multiple tool calls)
      while (response.functionCalls()?.length) {
        const calls = response.functionCalls()!;

        // Execute every requested function call in parallel
        const toolResults = await Promise.all(
          calls.map(async (call) => {
            if (call.name === 'get_property_tax_savings') {
              const args = call.args as { query: string };
              const data = await fetchSavings(args.query);
              return {
                functionResponse: {
                  name: call.name,
                  response: data,
                },
              };
            }
            return {
              functionResponse: {
                name: call.name,
                response: { error: 'Unknown function' },
              },
            };
          }),
        );

        // 3. Send all tool results back to Gemini
        result = await chatRef.current.sendMessage(toolResults as unknown as (string | Part)[]);
        response = result.response;
      }

      // 4. Display Gemini's final text answer
      const text = response.text();
      addMessage('model', text);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'An unexpected error occurred.';
      addMessage('model', `Sorry, something went wrong: ${message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-linear-to-br from-slate-900 via-slate-800 to-slate-900 p-4">
      <Card className="flex w-full max-w-2xl flex-col shadow-2xl border-slate-700 bg-slate-900/80 backdrop-blur-sm"
        style={{ height: 'min(700px, 90vh)' }}>

        {/* Header */}
        <CardHeader className="shrink-0 border-b border-slate-700 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-600 text-white font-bold text-lg shadow">
              F
            </div>
            <div>
              <CardTitle className="text-white text-base leading-tight">
                Fivestone Tax Assistant
              </CardTitle>
              <p className="text-xs text-emerald-400 mt-0.5">
                Powered by Gemini · Texas property tax savings
              </p>
            </div>
          </div>
        </CardHeader>

        {/* Messages */}
        <CardContent className="flex-1 overflow-hidden p-0">
          <ScrollArea className="h-full px-4 py-4">
            <div className="flex flex-col gap-3">
              {messages.map((msg) => (
                <MessageBubble key={msg.id} message={msg} />
              ))}

              {isLoading && (
                <div className="flex items-end gap-2">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white text-xs font-bold">
                    F
                  </div>
                  <div className="rounded-2xl rounded-bl-sm bg-slate-700 px-4 py-2.5">
                    <TypingIndicator />
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          </ScrollArea>
        </CardContent>

        {/* Input bar */}
        <div className="shrink-0 border-t border-slate-700 px-4 py-3">
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => { e.preventDefault(); void handleSend(); }}
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Enter a Texas address or property ID…"
              disabled={isLoading}
              className="flex-1 border-slate-600 bg-slate-800 text-white placeholder:text-slate-400 focus-visible:ring-emerald-500"
            />
            <Button
              type="submit"
              disabled={isLoading || !input.trim()}
              className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 disabled:opacity-50"
            >
              <SendIcon />
            </Button>
          </form>
          <p className="mt-1.5 text-center text-[11px] text-slate-500">
            Demo — not financial or legal advice.
          </p>
        </div>
      </Card>
    </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function MessageBubble({ message }: { message: Message }) {
  const isUser = message.role === 'user';

  return (
    <div className={`flex items-end gap-2 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
      {/* Avatar */}
      {!isUser && (
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white text-xs font-bold">
          F
        </div>
      )}

      {/* Bubble */}
      <div
        className={[
          'max-w-[75%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed',
          isUser
            ? 'rounded-br-sm bg-emerald-600 text-white'
            : 'rounded-bl-sm bg-slate-700 text-slate-100',
        ].join(' ')}
      >
        <FormattedText text={message.text} />
      </div>
    </div>
  );
}

/** Renders **bold** markdown and newlines without a heavy markdown library. */
function FormattedText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, li) => {
        const parts = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <span key={li}>
            {parts.map((part, pi) =>
              part.startsWith('**') && part.endsWith('**') ? (
                <strong key={pi}>{part.slice(2, -2)}</strong>
              ) : (
                <span key={pi}>{part}</span>
              ),
            )}
            {li < lines.length - 1 && <br />}
          </span>
        );
      })}
    </>
  );
}

function TypingIndicator() {
  return (
    <span className="flex items-center gap-1">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="block h-2 w-2 rounded-full bg-emerald-400 animate-bounce"
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </span>
  );
}

function SendIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="h-4 w-4"
    >
      <path d="M3.478 2.405a.75.75 0 0 0-.926.94l2.432 7.905H13.5a.75.75 0 0 1 0 1.5H4.984l-2.432 7.905a.75.75 0 0 0 .926.94 60.519 60.519 0 0 0 18.445-8.986.75.75 0 0 0 0-1.218A60.517 60.517 0 0 0 3.478 2.405Z" />
    </svg>
  );
}
