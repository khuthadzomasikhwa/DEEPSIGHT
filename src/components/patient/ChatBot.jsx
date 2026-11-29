import React, { useState, useRef, useEffect } from 'react';
import { FaEye, FaRobot, FaPaperPlane, FaUser, FaSpinner, FaComments } from 'react-icons/fa';
import { askDeepSightAssistant } from '../../utils/deepSightAssistant';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { buildPatientDisplayName, formatDisplayName } from '../../utils/formatDisplayName';
import { ANNOUNCEMENT_COLUMNS, currentAnnouncements } from '../../utils/announcements';

const welcomeMessage = (patientName) => {
  const hello = patientName ? `Hello ${patientName}!` : 'Hello!';
  return {
    type: 'bot',
    welcome: true,
    content:
      `${hello} I'm your **DeepSight AI Eye Care Assistant**.\n\nI can help with:\n• Eye conditions DeepSight screens for (glaucoma, cataracts, diabetic retinopathy, AMD, and more)\n• How to use DeepSight: Book Appointment, My Appointments, beneficiaries, profile, viewing scans your ophthalmologist uploads\n• Welcome-page info: pricing, contact, hours, and current announcements\n\nWhat would you like to know today?`,
  };
};

/** Simple **bold** + line-break rendering for assistant replies. */
function FormattedBotText({ text }) {
  if (!text) return null;
  return String(text)
    .split('\n')
    .map((line, lineIdx) => {
      const parts = [];
      const regex = /\*\*(.+?)\*\*/g;
      let last = 0;
      let match;
      let key = 0;
      while ((match = regex.exec(line)) !== null) {
        if (match.index > last) parts.push(line.slice(last, match.index));
        parts.push(<strong key={`b-${lineIdx}-${key++}`}>{match[1]}</strong>);
        last = match.index + match[0].length;
      }
      if (last < line.length) parts.push(line.slice(last));
      if (parts.length === 0) parts.push('\u00A0');

      return (
        <span key={`l-${lineIdx}`} style={{ display: 'block' }}>
          {parts}
        </span>
      );
    });
}

const ChatBot = () => {
  const { currentUser, profile } = useAuth();
  const [question, setQuestion] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [chatHistory, setChatHistory] = useState(() => [welcomeMessage('')]);
  const [patientName, setPatientName] = useState('');
  const [announcements, setAnnouncements] = useState([]);
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [question]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatHistory, isLoading]);

  useEffect(() => {
    let cancelled = false;
    const loadContext = async () => {
      if (currentUser?.id) {
        const { data } = await supabase
          .from('patients')
          .select('title, initials, last_name')
          .eq('id', currentUser.id)
          .maybeSingle();
        if (!cancelled) {
          const fromPatient = buildPatientDisplayName(data);
          setPatientName(
            fromPatient ||
              formatDisplayName(profile?.display_name) ||
              currentUser.email?.split('@')[0] ||
              ''
          );
        }
      }
      const { data, error } = await supabase
        .from('announcements')
        .select(ANNOUNCEMENT_COLUMNS)
        .order('created_at', { ascending: false });
      if (error) console.error('Error loading announcements for assistant:', error);
      if (!cancelled) setAnnouncements(error ? [] : currentAnnouncements(data));
    };
    loadContext();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, profile?.display_name, currentUser?.email]);

  useEffect(() => {
    setChatHistory((prev) =>
      prev.map((item) => (item.welcome ? welcomeMessage(patientName) : item))
    );
  }, [patientName]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!question.trim() || isLoading) return;

    const userQuestion = question.trim();
    setQuestion('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    setChatHistory((prev) => [...prev, { type: 'user', content: userQuestion }]);
    setIsLoading(true);

    try {
      // Pass history before the new user message for context (welcome + prior turns)
      const historyForModel = chatHistory.filter((item) => !item.welcome);
      const { answer } = await askDeepSightAssistant(userQuestion, historyForModel, {
        patientName,
        announcements,
      });
      setChatHistory((prev) => [...prev, { type: 'bot', content: answer }]);
    } catch (error) {
      console.error('DeepSight assistant error:', error);
      setChatHistory((prev) => [
        ...prev,
        {
          type: 'bot',
          content:
            "Sorry — I hit a temporary issue. Please try again in a moment.\n\nFor personal medical concerns, book or chat with your ophthalmologist on DeepSight.",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#f0f4f8',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '2rem',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '900px',
          height: '85vh',
          backgroundColor: 'white',
          borderRadius: '24px',
          boxShadow: '0 8px 30px rgba(0,0,0,0.08)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlueDark})`,
            color: 'white',
            padding: '1.25rem 1.5rem',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div
            style={{
              backgroundColor: 'rgba(255,255,255,0.2)',
              borderRadius: '50%',
              padding: '10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <FaRobot size={24} />
          </div>
          <div style={{ flex: 1 }}>
            <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '600' }}>DeepSight AI Assistant</h2>
            <p style={{ margin: 0, fontSize: '0.8rem', opacity: 0.9 }}>Your AI-powered eye care guide</p>
          </div>
          <FaEye size={24} />
        </div>

        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '1.5rem',
            backgroundColor: '#fafcfd',
          }}
        >
          {chatHistory.map((item, index) => (
            <div
              key={`${item.type}-${index}-${String(item.content).slice(0, 12)}`}
              style={{
                display: 'flex',
                justifyContent: item.type === 'user' ? 'flex-end' : 'flex-start',
                marginBottom: '1.25rem',
              }}
            >
              <div
                style={{
                  maxWidth: '80%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: item.type === 'user' ? 'flex-end' : 'flex-start',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    marginBottom: '0.25rem',
                  }}
                >
                  {item.type === 'bot' && (
                    <div
                      style={{
                        backgroundColor: deepSightBlue,
                        borderRadius: '50%',
                        width: '28px',
                        height: '28px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <FaRobot size={14} color="white" />
                    </div>
                  )}
                  <span style={{ fontSize: '0.75rem', color: '#636e72', fontWeight: '500' }}>
                    {item.type === 'user' ? patientName || 'You' : 'DeepSight AI'}
                  </span>
                  {item.type === 'user' && (
                    <div
                      style={{
                        backgroundColor: deepSightBlue,
                        borderRadius: '50%',
                        width: '28px',
                        height: '28px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <FaUser size={14} color="white" />
                    </div>
                  )}
                </div>
                <div
                  style={{
                    backgroundColor: item.type === 'user' ? deepSightBlue : 'white',
                    color: item.type === 'user' ? 'white' : '#2d3436',
                    padding: '0.75rem 1rem',
                    borderRadius: item.type === 'user' ? '18px 18px 4px 18px' : '18px 18px 18px 4px',
                    border: item.type === 'bot' ? '1px solid #e0e4e8' : 'none',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                    lineHeight: '1.5',
                    fontSize: '0.95rem',
                  }}
                >
                  {item.type === 'bot' ? (
                    <FormattedBotText text={item.content} />
                  ) : (
                    <span style={{ whiteSpace: 'pre-wrap' }}>{item.content}</span>
                  )}
                </div>
              </div>
            </div>
          ))}

          {isLoading && (
            <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: '1rem' }}>
              <div
                style={{
                  backgroundColor: 'white',
                  padding: '0.75rem 1rem',
                  borderRadius: '18px',
                  border: '1px solid #e0e4e8',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}
              >
                <FaSpinner size={16} color={deepSightBlue} style={{ animation: 'spin 1s linear infinite' }} />
                <span style={{ color: '#636e72', fontSize: '0.85rem' }}>DeepSight AI is thinking...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        <div
          style={{
            padding: '1.25rem 1.5rem',
            borderTop: '1px solid #e0e4e8',
            backgroundColor: 'white',
          }}
        >
          <form
            onSubmit={handleSubmit}
            style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end' }}
          >
            <textarea
              ref={textareaRef}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about DeepSight, booking, pricing, or eye health..."
              disabled={isLoading}
              rows={1}
              style={{
                flex: 1,
                padding: '0.875rem 1rem',
                borderRadius: '20px',
                border: '1px solid #e0e4e8',
                fontSize: '0.95rem',
                fontFamily: 'inherit',
                resize: 'none',
                outline: 'none',
                transition: 'border 0.2s ease',
                maxHeight: '120px',
                overflowY: 'auto',
                lineHeight: '1.4',
              }}
              onFocus={(e) => {
                e.target.style.borderColor = deepSightBlue;
              }}
              onBlur={(e) => {
                e.target.style.borderColor = '#e0e4e8';
              }}
            />
            <button
              type="submit"
              disabled={isLoading || !question.trim()}
              style={{
                backgroundColor: deepSightBlue,
                color: 'white',
                border: 'none',
                borderRadius: '50px',
                padding: '0.875rem 1.75rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                cursor: isLoading || !question.trim() ? 'not-allowed' : 'pointer',
                opacity: isLoading || !question.trim() ? 0.6 : 1,
                transition: 'all 0.3s ease',
                fontWeight: '500',
                fontSize: '0.95rem',
              }}
              onMouseOver={(e) => {
                if (!isLoading && question.trim()) e.currentTarget.style.backgroundColor = deepSightBlueDark;
              }}
              onMouseOut={(e) => {
                if (!isLoading && question.trim()) e.currentTarget.style.backgroundColor = deepSightBlue;
              }}
            >
              {isLoading ? (
                <>
                  <FaSpinner size={16} style={{ animation: 'spin 1s linear infinite' }} />
                  <span>Thinking...</span>
                </>
              ) : (
                <>
                  <FaPaperPlane size={14} />
                  <span>Send</span>
                </>
              )}
            </button>
          </form>
        </div>

        <div
          style={{
            padding: '0.75rem 1.5rem',
            textAlign: 'center',
            backgroundColor: '#f8f9fa',
            borderTop: '1px solid #e0e4e8',
            fontSize: '0.7rem',
            color: '#95a5a6',
          }}
        >
          <FaComments size={12} style={{ marginRight: '0.25rem' }} />
          For informational purposes only. Always consult your ophthalmologist for medical advice.
        </div>
      </div>

      <style>
        {`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}
      </style>
    </div>
  );
};

export default ChatBot;
