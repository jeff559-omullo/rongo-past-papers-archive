import React, { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Send, Loader2, Sparkles, Upload } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface PaperAIChatProps {
  paper?: {
    title: string;
    course?: { code: string; name: string };
  };
}

const PaperAIChat: React.FC<PaperAIChatProps> = ({ paper }) => {
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: `Hi! I'm your AI assistant for "${paper?.title || 'this paper'}". 

📤 Upload the PDF using the "Upload PDF" button below
💬 Then ask me anything about the paper!

I can help you with:
• Summarizing content
• Explaining concepts
• Finding specific information
• Preparing for exams`,
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedText, setUploadedText] = useState<string>('');
  const [isPaperLoaded, setIsPaperLoaded] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedFile(file);
    setIsLoading(true);
    toast({ title: 'Uploading...', description: 'Extracting paper content, please wait.' });

    try {
      const formData = new FormData();
      formData.append('file', file);

      const { data: result, error: extractionError } = await supabase.functions.invoke<{
        success: boolean;
        text: string;
        error?: string;
      }>('extract-paper-text', { body: formData });
      if (extractionError) throw extractionError;

      if (result?.success && result.text) {
        const text = String(result.text);
        setUploadedText(text);
        setIsPaperLoaded(true);
        const len = text.trim().length;
        const looksScanned = len < 800;

        setMessages(prev => [
          ...prev,
          {
            role: 'assistant',
            content: looksScanned
              ? `⚠️ I loaded the PDF, but it looks like a scanned image with very little selectable text.
AI answers may be limited or generic.

Tips:
• Try a text-based PDF version if possible
• Or paste the paper text manually using the "Paste text" option below`
              : `✅ Paper loaded successfully! I now have the content and can answer your questions about it.`,
          },
        ]);

        toast({
          title: looksScanned ? 'Loaded with limited text' : 'Paper loaded!',
          description: looksScanned
            ? 'This PDF seems scanned; consider pasting text manually for best results.'
            : 'You can now ask questions about the content.',
        });

        if (looksScanned) setShowManualInput(true);
      } else {
        throw new Error(result?.error || 'Failed to extract text');
      }
    } catch (error) {
      console.error('Upload error:', error);
      toast({
        title: 'Upload Failed',
        description: error instanceof Error ? error.message : 'Could not extract the paper text. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
      e.target.value = '';
    }
  };

  const streamChat = async (userMessage: string) => {
    const chatUrl = `${import.meta.env.VITE_SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/paper-chat`;
    const newMessages = [...messages, { role: 'user' as const, content: userMessage }];
    setMessages(newMessages);
    setIsLoading(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      };
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;

      const response = await fetch(chatUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          messages: newMessages.map((message) => ({ role: message.role, content: message.content })),
          paperContext: uploadedText
            ? {
                title: paper?.title || 'Unknown Paper',
                course: `${paper?.course?.code || ''} - ${paper?.course?.name || ''}`,
                content: uploadedText.slice(0, 30000),
              }
            : null,
        }),
      });

      if (!response.ok) {
        if (response.status === 429) {
          toast({ title: 'Rate limited', description: 'Too many requests. Please wait a moment and try again.' });
        } else if (response.status === 402) {
          toast({ title: 'AI credits required', description: 'Workspace credits are exhausted. Please try again later.' });
        } else {
          toast({ title: 'AI error', description: 'Failed to get AI response. Please retry.' });
        }
        throw new Error(`AI error: ${response.status}`);
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let assistantMessage = '';
      setMessages((prev) => [...prev, { role: 'assistant', content: '' }]);

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        const cleanText = chunk
          .split('\n')
          .map((line) => {
            try {
              if (line.startsWith('data:')) {
                const json = JSON.parse(line.replace('data: ', '').trim());
                return json.choices?.[0]?.delta?.content || '';
              }
            } catch {
              return '';
            }
            return '';
          })
          .join('');

        assistantMessage += cleanText;
        setMessages((prev) => {
          const updated = [...prev];
          updated[updated.length - 1].content = assistantMessage;
          return updated;
        });
      }
    } catch (error) {
      console.error('Chat error:', error);
      toast({
        title: 'Error',
        description: 'Something went wrong while chatting.',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;
    if (!isPaperLoaded) {
      toast({
        title: 'Paper not loaded',
        description: 'Upload a PDF or paste the paper text before asking questions.',
      });
      setShowManualInput(true);
      return;
    }
    const userMessage = input.trim();
    setInput('');
    await streamChat(userMessage);
  };

  return (
    <div className="flex flex-col h-full bg-gradient-to-b from-background to-muted/20">
      <div className="px-4 py-2 border-b bg-card/50 backdrop-blur-sm">
        <div className="flex items-center gap-2 text-sm">
          {isPaperLoaded ? (
            <>
              <div className="h-2 w-2 rounded-full bg-green-500 animate-pulse" />
              <span className="text-muted-foreground">Paper loaded • Ready to answer questions</span>
            </>
          ) : (
            <>
              <div className="h-2 w-2 rounded-full bg-yellow-500" />
              <span className="text-muted-foreground">Upload a PDF to get started</span>
            </>
          )}
        </div>
      </div>

      <ScrollArea className="flex-1 p-4 space-y-4">
        {messages.map((message, index) => (
          <div key={index} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'} animate-fade-in`}>
            <div
              className={`max-w-[85%] px-5 py-3 rounded-2xl shadow-sm ${
                message.role === 'user'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-card border border-border'
              }`}
              style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
            >
              {message.role === 'assistant' && (
                <div className="flex items-center gap-2 mb-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <span className="text-xs font-semibold text-primary">AI Assistant</span>
                </div>
              )}
              <p className="text-sm whitespace-pre-wrap leading-relaxed">{message.content}</p>
            </div>
          </div>
        ))}
        <div ref={scrollRef} />
      </ScrollArea>

      <div className="p-4 border-t bg-card/50 backdrop-blur-sm">
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2">
            <label
              className={`flex items-center gap-2 cursor-pointer px-4 py-3 rounded-xl text-sm font-medium transition-all ${
                isPaperLoaded
                  ? 'bg-green-500/10 text-green-600 border border-green-500/20'
                  : 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm'
              }`}
            >
              <Upload className="h-4 w-4" />
              <span className="hidden sm:inline">{isPaperLoaded ? '✓ Loaded' : 'Upload PDF'}</span>
              <input type="file" accept="application/pdf,.pdf" hidden onChange={handleFileUpload} disabled={isLoading} />
            </label>
            <Button variant="secondary" size="sm" onClick={() => setShowManualInput((value) => !value)}>
              {showManualInput ? 'Hide Paste Text' : 'Paste Text'}
            </Button>
          </div>

          {showManualInput && (
            <div className="rounded-xl border p-3 bg-background">
              <Textarea
                placeholder="Paste the paper text here (headings, questions, content)..."
                className="min-h-[120px]"
                value={uploadedText}
                onChange={(event) => setUploadedText(event.target.value)}
              />
              <div className="flex justify-end mt-2">
                <Button
                  onClick={() => {
                    if (uploadedText.trim().length < 50) {
                      toast({ title: 'Too little text', description: 'Please paste more content for accurate answers.' });
                      return;
                    }
                    setIsPaperLoaded(true);
                    toast({ title: 'Paper text loaded', description: 'You can now ask questions.' });
                    setMessages((prev) => [
                      ...prev,
                      { role: 'assistant', content: '✅ I have your pasted text. Ask me anything about it!' },
                    ]);
                  }}
                  variant="default"
                  size="sm"
                >
                  Use This Text
                </Button>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex gap-2">
            <Textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={isPaperLoaded ? 'Ask your question...' : 'Upload or paste the paper text to start chatting...'}
              className="min-h-[56px] max-h-32 resize-none flex-1 bg-background"
              disabled={isLoading}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  handleSubmit(event);
                }
              }}
            />
            <Button
              type="submit"
              disabled={isLoading || !input.trim()}
              size="icon"
              className="h-[56px] w-[56px] shadow-sm"
            >
              {isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
            </Button>
          </form>
        </div>
        <p className="text-xs text-muted-foreground mt-2 text-center">
          Press Enter to send • Shift+Enter for new line
        </p>
      </div>
    </div>
  );
};

export default PaperAIChat;
