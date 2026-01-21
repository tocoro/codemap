import React, { useState, useRef, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';

interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp?: number;
}

interface Session {
  sessionId: string;
  summary: string;
  lastModified: string;
  size: number;
}

interface Project {
  folder: string;
  displayPath: string;
  sessionCount: number;
  lastModified: string;
}

interface ChatPaneProps {
  isOpen: boolean;
  onToggle: () => void;
  width: number;
  onWidthChange: (width: number) => void;
}

const SERVER_URL = 'http://localhost:5174';
const MIN_WIDTH = 300;
const MAX_WIDTH = 800;

export function ChatPane({ isOpen, onToggle, width, onWidthChange }: ChatPaneProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);

  // Project & Session state
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedSession, setSelectedSession] = useState<Session | null>(null);
  const [showProjects, setShowProjects] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const resizeRef = useRef<HTMLDivElement>(null);
  const isResizing = useRef(false);

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Focus input when panel opens
  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
      fetchProjects();
    }
  }, [isOpen]);

  // Fetch projects on mount
  const fetchProjects = async () => {
    try {
      const response = await fetch(`${SERVER_URL}/api/projects`);
      if (response.ok) {
        const data = await response.json();
        setProjects(data.projects || []);
        // Auto-select first project if none selected
        if (!selectedProject && data.projects?.length > 0) {
          setSelectedProject(data.projects[0].folder);
        }
      }
    } catch (error) {
      console.error('Failed to fetch projects:', error);
    }
  };

  // Fetch sessions for a specific project
  const fetchSessionsForProject = async (projectFolder: string) => {
    setLoadingSessions(true);
    try {
      const response = await fetch(`${SERVER_URL}/api/sessions/${projectFolder}`);
      if (response.ok) {
        const data = await response.json();
        setSessions(data.sessions || []);
      }
    } catch (error) {
      console.error('Failed to fetch sessions:', error);
    } finally {
      setLoadingSessions(false);
    }
  };

  // Fetch session messages (past log)
  const fetchSessionMessages = async (projectFolder: string, sessId: string) => {
    setLoadingMessages(true);
    try {
      const response = await fetch(`${SERVER_URL}/api/sessions/${projectFolder}/${sessId}/messages`);
      if (response.ok) {
        const data = await response.json();
        const msgs: ChatMessage[] = (data.messages || []).map((m: { role: string; content: string; timestamp?: number }) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
          timestamp: m.timestamp
        }));
        setMessages(msgs);
      }
    } catch (error) {
      console.error('Failed to fetch session messages:', error);
    } finally {
      setLoadingMessages(false);
    }
  };

  // Fetch sessions when selected project changes
  useEffect(() => {
    if (selectedProject) {
      fetchSessionsForProject(selectedProject);
      // Clear selected session when project changes
      setSelectedSession(null);
      setSessionId(null);
    }
  }, [selectedProject]);

  // Resize handling
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isResizing.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing.current) return;
      const newWidth = window.innerWidth - e.clientX;
      onWidthChange(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, newWidth)));
    };

    const handleMouseUp = () => {
      isResizing.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [onWidthChange]);

  const toggleProjects = () => {
    if (!showProjects) {
      fetchProjects();
    }
    setShowProjects(!showProjects);
    setShowSessions(false);
  };

  const toggleSessions = () => {
    if (!showSessions && selectedProject) {
      fetchSessionsForProject(selectedProject);
    }
    setShowSessions(!showSessions);
    setShowProjects(false);
  };

  const selectProject = (project: Project) => {
    setSessions([]);
    setShowProjects(false);
    setShowSessions(false);
    setSelectedSession(null);
    setSessionId(null);
    setSelectedProject(project.folder);
    setMessages([]);
  };

  const selectSession = (session: Session) => {
    setSelectedSession(session);
    setSessionId(session.sessionId);
    setShowSessions(false);
    // Load past messages for this session
    if (selectedProject) {
      fetchSessionMessages(selectedProject, session.sessionId);
    }
  };

  const startNewChat = () => {
    setSelectedSession(null);
    setSessionId(null);
    setMessages([]);
  };

  const sendMessage = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage: ChatMessage = {
      role: 'user',
      content: input.trim(),
      timestamp: Date.now(),
    };

    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);

    try {
      const response = await fetch(`${SERVER_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMessage.content,
          sessionId: sessionId,
          projectFolder: selectedProject,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error: ${response.status}`);
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let assistantContent = '';

      setMessages(prev => [...prev, {
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
      }]);

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));

              if (data.type === 'system' && data.sessionId) {
                setSessionId(data.sessionId);
              } else if (data.type === 'assistant' && data.content) {
                const content = data.content;
                if (content && typeof content === 'object' && content.content) {
                  for (const block of content.content) {
                    if (block.type === 'text') {
                      assistantContent += block.text;
                    }
                  }
                } else if (typeof content === 'string') {
                  assistantContent += content;
                }

                setMessages(prev => {
                  const updated = [...prev];
                  if (updated.length > 0) {
                    updated[updated.length - 1] = {
                      ...updated[updated.length - 1],
                      content: assistantContent,
                    };
                  }
                  return updated;
                });
              } else if (data.type === 'result') {
                if (data.result) {
                  setMessages(prev => {
                    const updated = [...prev];
                    if (updated.length > 0 && !updated[updated.length - 1].content) {
                      updated[updated.length - 1] = {
                        ...updated[updated.length - 1],
                        content: data.result,
                      };
                    }
                    return updated;
                  });
                }
              } else if (data.type === 'error') {
                setMessages(prev => [...prev.slice(0, -1), {
                  role: 'system',
                  content: `Error: ${data.error}`,
                  timestamp: Date.now(),
                }]);
              }
            } catch {
              // Ignore parse errors
            }
          }
        }
      }
    } catch (error) {
      console.error('Chat error:', error);
      setMessages(prev => [...prev, {
        role: 'system',
        content: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
        timestamp: Date.now(),
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const days = Math.floor(hours / 24);

    if (days > 0) return `${days}d ago`;
    if (hours > 0) return `${hours}h ago`;
    return 'Just now';
  };

  const getProjectName = (folder: string) => {
    const parts = folder.split('-');
    return parts[parts.length - 1] || folder;
  };

  const currentProject = projects.find(p => p.folder === selectedProject);

  if (!isOpen) {
    return (
      <button
        onClick={onToggle}
        style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          width: '60px',
          height: '60px',
          borderRadius: '50%',
          background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
          border: 'none',
          cursor: 'pointer',
          boxShadow: '0 4px 15px rgba(102, 126, 234, 0.4)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'transform 0.2s, box-shadow 0.2s',
          zIndex: 1000,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.transform = 'scale(1.1)';
          e.currentTarget.style.boxShadow = '0 6px 20px rgba(102, 126, 234, 0.6)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.transform = 'scale(1)';
          e.currentTarget.style.boxShadow = '0 4px 15px rgba(102, 126, 234, 0.4)';
        }}
      >
        <svg width="28" height="28" viewBox="0 0 24 24" fill="white">
          <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/>
        </svg>
      </button>
    );
  }

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      right: 0,
      width: `${width}px`,
      height: '100vh',
      background: '#1a1a2e',
      display: 'flex',
      flexDirection: 'column',
      zIndex: 1000,
      borderLeft: '1px solid rgba(255, 255, 255, 0.1)',
    }}>
      {/* Resize Handle */}
      <div
        ref={resizeRef}
        onMouseDown={handleMouseDown}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: '6px',
          cursor: 'col-resize',
          background: 'transparent',
          zIndex: 1002,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = 'rgba(102, 126, 234, 0.5)';
        }}
        onMouseLeave={(e) => {
          if (!isResizing.current) {
            e.currentTarget.style.background = 'transparent';
          }
        }}
      />

      {/* Header */}
      <div style={{
        padding: '12px 16px',
        background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
          </svg>
          <span style={{ color: 'white', fontWeight: 600, fontSize: '14px' }}>
            Claude Chat
          </span>
        </div>
        <button
          onClick={onToggle}
          style={{
            background: 'rgba(255, 255, 255, 0.2)',
            border: 'none',
            borderRadius: '6px',
            width: '28px',
            height: '28px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="white">
            <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
          </svg>
        </button>
      </div>

      {/* Project Selector */}
      <div style={{
        padding: '8px 12px',
        background: '#16162a',
        borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
        flexShrink: 0,
      }}>
        <button
          onClick={toggleProjects}
          style={{
            width: '100%',
            padding: '8px 12px',
            background: showProjects ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' : '#2d2d44',
            border: 'none',
            borderRadius: '8px',
            color: 'white',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '13px',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
            </svg>
            {currentProject ? getProjectName(currentProject.folder) : 'Select Project'}
          </span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style={{
            transform: showProjects ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.2s',
          }}>
            <path d="M7 10l5 5 5-5z"/>
          </svg>
        </button>

        {/* Project Dropdown */}
        {showProjects && (
          <div style={{
            marginTop: '4px',
            background: '#2d2d44',
            borderRadius: '8px',
            maxHeight: '200px',
            overflow: 'auto',
          }}>
            {projects.length === 0 ? (
              <div style={{ padding: '12px', textAlign: 'center', color: 'rgba(255,255,255,0.5)', fontSize: '12px' }}>
                No projects found
              </div>
            ) : (
              projects.map((project) => (
                <div
                  key={project.folder}
                  onClick={() => selectProject(project)}
                  style={{
                    padding: '8px 12px',
                    cursor: 'pointer',
                    borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
                    background: project.folder === selectedProject ? 'rgba(102, 126, 234, 0.2)' : 'transparent',
                  }}
                  onMouseEnter={(e) => {
                    if (project.folder !== selectedProject) {
                      e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = project.folder === selectedProject ? 'rgba(102, 126, 234, 0.2)' : 'transparent';
                  }}
                >
                  <div style={{ color: 'white', fontSize: '12px', fontWeight: project.folder === selectedProject ? 600 : 400 }}>
                    {getProjectName(project.folder)}
                  </div>
                  <div style={{ color: 'rgba(255, 255, 255, 0.5)', fontSize: '10px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {project.sessionCount} sessions
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Session Selector (below Project) */}
      <div style={{
        padding: '8px 12px',
        background: '#16162a',
        borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={toggleSessions}
            disabled={!selectedProject}
            style={{
              flex: 1,
              padding: '8px 12px',
              background: showSessions ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' : '#2d2d44',
              border: 'none',
              borderRadius: '8px',
              color: selectedProject ? 'white' : 'rgba(255,255,255,0.3)',
              cursor: selectedProject ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '12px',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"/>
              </svg>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {selectedSession ? selectedSession.summary.slice(0, 30) + (selectedSession.summary.length > 30 ? '...' : '') : 'Select Session'}
              </span>
            </span>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" style={{
              transform: showSessions ? 'rotate(180deg)' : 'none',
              transition: 'transform 0.2s',
              flexShrink: 0,
            }}>
              <path d="M7 10l5 5 5-5z"/>
            </svg>
          </button>
          <button
            onClick={startNewChat}
            disabled={!selectedProject}
            title="New Chat"
            style={{
              padding: '8px 12px',
              background: '#2d2d44',
              border: 'none',
              borderRadius: '8px',
              color: selectedProject ? 'white' : 'rgba(255,255,255,0.3)',
              cursor: selectedProject ? 'pointer' : 'not-allowed',
              fontSize: '12px',
            }}
          >
            + New
          </button>
        </div>

        {/* Session Dropdown */}
        {showSessions && (
          <div style={{
            marginTop: '4px',
            background: '#2d2d44',
            borderRadius: '8px',
            maxHeight: '250px',
            overflow: 'auto',
          }}>
            {loadingSessions ? (
              <div style={{ padding: '12px', textAlign: 'center', color: 'rgba(255,255,255,0.5)', fontSize: '12px' }}>
                Loading...
              </div>
            ) : sessions.length === 0 ? (
              <div style={{ padding: '12px', textAlign: 'center', color: 'rgba(255,255,255,0.5)', fontSize: '12px' }}>
                No sessions found
              </div>
            ) : (
              sessions.map((session) => (
                <div
                  key={session.sessionId}
                  onClick={() => selectSession(session)}
                  style={{
                    padding: '8px 12px',
                    cursor: 'pointer',
                    borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
                    background: session.sessionId === selectedSession?.sessionId ? 'rgba(102, 126, 234, 0.2)' : 'transparent',
                  }}
                  onMouseEnter={(e) => {
                    if (session.sessionId !== selectedSession?.sessionId) {
                      e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = session.sessionId === selectedSession?.sessionId ? 'rgba(102, 126, 234, 0.2)' : 'transparent';
                  }}
                >
                  <div style={{ color: 'white', fontSize: '11px', marginBottom: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {session.summary}
                  </div>
                  <div style={{ color: 'rgba(255, 255, 255, 0.5)', fontSize: '10px' }}>
                    {formatDate(session.lastModified)}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Messages */}
      <div style={{
        flex: 1,
        overflow: 'auto',
        padding: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}>
        {loadingMessages ? (
          <div style={{ color: 'rgba(255, 255, 255, 0.5)', textAlign: 'center', marginTop: '40px' }}>
            Loading messages...
          </div>
        ) : messages.length === 0 ? (
          <div style={{
            color: 'rgba(255, 255, 255, 0.5)',
            textAlign: 'center',
            marginTop: '40px',
            padding: '0 20px',
          }}>
            <p style={{ marginBottom: '8px', fontSize: '14px' }}>
              {selectedSession ? 'No messages in this session' : 'Start a new chat!'}
            </p>
            <p style={{ fontSize: '12px' }}>
              {selectedProject
                ? 'Type a message below or select a past session above.'
                : 'Select a project to begin.'}
            </p>
          </div>
        ) : (
          messages.map((msg, i) => (
            <div
              key={i}
              style={{
                alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '90%',
                padding: '8px 12px',
                borderRadius: msg.role === 'user' ? '12px 12px 4px 12px' : '12px 12px 12px 4px',
                background: msg.role === 'user'
                  ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)'
                  : msg.role === 'system'
                  ? 'rgba(255, 107, 107, 0.8)'
                  : '#2d2d44',
                color: 'white',
                fontSize: '13px',
                lineHeight: '1.5',
                wordBreak: 'break-word',
              }}
              className="chat-message"
            >
              {msg.role === 'assistant' ? (
                <ReactMarkdown>{msg.content || (isLoading && i === messages.length - 1 ? '...' : '')}</ReactMarkdown>
              ) : (
                msg.content || (isLoading && i === messages.length - 1 ? '...' : '')
              )}
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div style={{
        padding: '12px',
        borderTop: '1px solid rgba(255, 255, 255, 0.1)',
        background: '#16162a',
        flexShrink: 0,
      }}>
        <div style={{
          display: 'flex',
          gap: '8px',
          alignItems: 'flex-end',
        }}>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={selectedProject ? "Ask Claude..." : "Select a project first"}
            disabled={isLoading || !selectedProject}
            style={{
              flex: 1,
              padding: '10px',
              borderRadius: '10px',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              background: '#1a1a2e',
              color: 'white',
              fontSize: '13px',
              resize: 'none',
              minHeight: '40px',
              maxHeight: '100px',
              outline: 'none',
              fontFamily: 'inherit',
            }}
            rows={1}
          />
          <button
            onClick={sendMessage}
            disabled={isLoading || !input.trim() || !selectedProject}
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              border: 'none',
              background: isLoading || !input.trim() || !selectedProject
                ? '#3d3d5c'
                : 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
              cursor: isLoading || !input.trim() || !selectedProject ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {isLoading ? (
              <div style={{
                width: '18px',
                height: '18px',
                border: '2px solid rgba(255,255,255,0.3)',
                borderTopColor: 'white',
                borderRadius: '50%',
                animation: 'spin 1s linear infinite',
              }} />
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="white">
                <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
              </svg>
            )}
          </button>
        </div>
      </div>

      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
        .chat-message p {
          margin: 0 0 8px 0;
        }
        .chat-message p:last-child {
          margin-bottom: 0;
        }
        .chat-message code {
          background: rgba(0, 0, 0, 0.3);
          padding: 2px 6px;
          border-radius: 4px;
          font-family: 'Consolas', 'Monaco', monospace;
          font-size: 12px;
        }
        .chat-message pre {
          background: rgba(0, 0, 0, 0.4);
          padding: 10px;
          border-radius: 6px;
          overflow-x: auto;
          margin: 8px 0;
        }
        .chat-message pre code {
          background: transparent;
          padding: 0;
        }
        .chat-message ul, .chat-message ol {
          margin: 8px 0;
          padding-left: 20px;
        }
        .chat-message li {
          margin: 4px 0;
        }
        .chat-message h1, .chat-message h2, .chat-message h3 {
          margin: 12px 0 8px 0;
          font-weight: 600;
        }
        .chat-message h1 { font-size: 16px; }
        .chat-message h2 { font-size: 15px; }
        .chat-message h3 { font-size: 14px; }
        .chat-message blockquote {
          border-left: 3px solid rgba(255, 255, 255, 0.3);
          margin: 8px 0;
          padding-left: 12px;
          color: rgba(255, 255, 255, 0.8);
        }
        .chat-message a {
          color: #a5b4fc;
          text-decoration: underline;
        }
        .chat-message table {
          border-collapse: collapse;
          margin: 8px 0;
          width: 100%;
        }
        .chat-message th, .chat-message td {
          border: 1px solid rgba(255, 255, 255, 0.2);
          padding: 6px 10px;
          text-align: left;
        }
        .chat-message th {
          background: rgba(0, 0, 0, 0.2);
        }
      `}</style>
    </div>
  );
}
