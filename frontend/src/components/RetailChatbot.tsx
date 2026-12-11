import React, { useState } from 'react';
import { ArrowRight, MessageSquare, Send, Sparkles, X } from 'lucide-react';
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
  'Tell me about SKU 23843',
  'What is the Manchester United forecast accuracy?',
  'Which VIP customers are at risk?',
  'Can this data predict profit or stockouts?',
];

const formatSimpleText = (text: string) =>
  text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx} className="font-semibold text-slate-900">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={idx} className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[11px]">{part.slice(1, -1)}</code>;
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
      text: 'Ask me any question about your 1.07M retail records—products, countries, cancellations, forecasts, VIP customers, or bundles. I compute live answers locally and can jump straight to the matching dashboard panel.',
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
          text: err instanceof Error ? err.message : 'Could not answer that question.',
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
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-3 text-xs font-semibold text-white shadow-lg transition-transform hover:scale-105 hover:bg-indigo-700"
        >
          <MessageSquare className="h-4 w-4" />
          Ask RETAILIQ (Local Assistant)
        </button>
      )}

      {open && (
        <div className="fixed bottom-5 right-5 z-50 flex h-[540px] w-[390px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-[#0F172A] px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-400" />
              <div>
                <div className="text-xs font-bold">RETAILIQ Local Assistant</div>
                <div className="text-[10px] text-slate-400">100% local · Zero external AI APIs</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
            <span>Auto-redirect to matching panel</span>
            <input
              type="checkbox"
              checked={autoRedirect}
              onChange={(e) => setAutoRedirect(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-xl px-3 py-2.5 leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-indigo-600 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-800'
                  }`}
                >
                  <div>{m.role === 'assistant' ? formatSimpleText(m.text) : m.text}</div>
                  {m.evidence && m.evidence.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-slate-200 pt-1.5 text-[11px] text-slate-600">
                      {m.evidence.map((ev, idx) => (
                        <li key={idx}>• {formatSimpleText(ev)}</li>
                      ))}
                    </ul>
                  )}
                  {m.redirect && (
                    <button
                      type="button"
                      onClick={() => onRedirect(m.redirect!.tab, m.redirect!.stock_code)}
                      className="mt-2.5 inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                    >
                      {m.redirect.label}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="text-[11px] italic text-slate-400">Querying local Parquet analytics...</div>
            )}
          </div>

          <div className="flex gap-1.5 overflow-x-auto border-t border-slate-100 bg-slate-50 px-3 py-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void sendQuestion(s)}
                className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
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
            className="flex items-center gap-2 border-t border-slate-200 p-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask any retail question..."
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="rounded-lg bg-indigo-600 p-2 text-white hover:bg-indigo-700 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
