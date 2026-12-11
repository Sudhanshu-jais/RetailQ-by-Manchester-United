import React, { useState } from 'react';
import { ArrowRight, MessageSquare, Send, X } from 'lucide-react';
import type { NavTab } from './Layout';
import { apiPost } from '../lib/api';

interface ChatRedirect {
  tab: NavTab;
  label: string;
  stock_code?: string;
}

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  evidence?: string[];
  redirect?: ChatRedirect;
}

interface RetailChatbotProps {
  onRedirect: (tab: NavTab, stockCode?: string) => void;
}

const SUGGESTIONS = [
  'How did Germany perform?',
  'Which product has the highest sale?',
  'How can I increase sales?',
  'Which VIP customers are at risk?',
  'Can this data predict profit?',
];

const formatSimpleText = (text: string) =>
  text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx} className="font-semibold text-[#111111]">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={idx} className="border border-[#E8E6E1] bg-[#F5F4F0] px-1 py-0.5 font-mono text-[11px] text-[#111111]">{part.slice(1, -1)}</code>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });

export const RetailChatbot: React.FC<RetailChatbotProps> = ({ onRedirect }) => {
  const [open, setOpen] = useState(false);
  const [autoRedirect, setAutoRedirect] = useState(true);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 0,
      role: 'assistant',
      text: 'Ask any question about the 1.07M retail records—products, countries, cancellations, forecasts, VIP buyers, or bundles. Answers are computed locally in real time.',
    },
  ]);

  const sendQuestion = async (qText?: string) => {
    const q = (qText ?? input).trim();
    if (!q || loading) return;
    if (!qText) setInput('');

    const userMsg: ChatMessage = { id: Date.now(), role: 'user', text: q };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const res = await apiPost<{
        answer: string;
        evidence?: string[];
        redirect?: ChatRedirect;
      }>('/api/chat', { question: q });

      const botMsg: ChatMessage = {
        id: Date.now() + 1,
        role: 'assistant',
        text: res.answer,
        evidence: res.evidence?.filter(Boolean),
        redirect: res.redirect,
      };
      setMessages((prev) => [...prev, botMsg]);

      if (autoRedirect && res.redirect) {
        onRedirect(res.redirect.tab, res.redirect.stock_code);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to process question.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 border border-[#111111] bg-[#111111] px-4 py-2.5 text-xs font-medium tracking-wide text-white transition-colors hover:bg-[#242424]"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          Ask RETAILIQ
        </button>
      )}

      {open && (
        <div className="fixed bottom-5 right-5 z-50 flex h-[540px] w-[390px] max-w-[calc(100vw-24px)] flex-col border border-[#242424] bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-white/10 bg-[#111111] px-4 py-3 text-white">
            <div>
              <div className="text-xs font-semibold tracking-wide">RETAILIQ Analyst</div>
              <div className="text-[10px] text-[#A69F92]">Local Intelligence · Zero External APIs</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 text-[#A69F92] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center justify-between border-b border-[#E8E6E1] bg-[#F5F4F0] px-3.5 py-2 text-[11px] text-[#77746F]">
            <span>Auto-navigate to matching workspace</span>
            <input
              type="checkbox"
              checked={autoRedirect}
              onChange={(e) => setAutoRedirect(e.target.checked)}
              className="accent-[#111111]"
            />
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] px-3.5 py-2.5 leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-[#111111] text-white'
                      : 'border border-[#E8E6E1] bg-[#F5F4F0] text-[#242424]'
                  }`}
                >
                  <div>{m.role === 'assistant' ? formatSimpleText(m.text) : m.text}</div>
                  {m.evidence && m.evidence.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-[#E8E6E1] pt-2 text-[11px] text-[#77746F]">
                      {m.evidence.map((ev, idx) => (
                        <li key={idx}>• {formatSimpleText(ev)}</li>
                      ))}
                    </ul>
                  )}
                  {m.redirect && (
                    <button
                      type="button"
                      onClick={() => onRedirect(m.redirect!.tab, m.redirect!.stock_code)}
                      className="mt-2.5 inline-flex items-center gap-1.5 bg-[#111111] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#242424]"
                    >
                      {m.redirect.label}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="text-[11px] text-[#77746F]">Querying cleaned dataset...</div>
            )}
          </div>

          <div className="flex gap-1.5 overflow-x-auto border-t border-[#E8E6E1] bg-[#F5F4F0] px-3 py-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void sendQuestion(s)}
                className="shrink-0 border border-[#E8E6E1] bg-white px-2.5 py-1 text-[10px] font-medium text-[#242424] hover:border-[#111111]"
              >
                {s}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion();
            }}
            className="flex items-center gap-2 border-t border-[#E8E6E1] bg-white p-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask any retail question..."
              className="flex-1 border border-[#E8E6E1] bg-[#F5F4F0] px-3 py-1.5 text-xs text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="bg-[#111111] p-2 text-white hover:bg-[#242424] disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
