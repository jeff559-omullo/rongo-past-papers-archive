import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { X, MessageSquare, Loader2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PaperAIChat from './PaperAIChat';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';

interface PaperViewerProps {
  isOpen: boolean;
  onClose: () => void;
  paper: {
    id: string;
    title: string;
    file_url: string;
    course: {
      code: string;
      name: string;
    };
  } | null;
}

const PaperViewer: React.FC<PaperViewerProps> = ({ isOpen, onClose, paper }) => {
  const [activeTab, setActiveTab] = useState<string>('viewer');
  const [viewerUrl, setViewerUrl] = useState<string>('');
  const [isPreparingViewer, setIsPreparingViewer] = useState(false);
  const [viewerError, setViewerError] = useState<string>('');
  const { toast } = useToast();

  useEffect(() => {
    if (!isOpen || !paper?.file_url) {
      setViewerUrl('');
      setViewerError('');
      setIsPreparingViewer(false);
      return;
    }

    let cancelled = false;
    const preparePaperUrls = async () => {
      setViewerUrl('');
      setViewerError('');
      setIsPreparingViewer(true);
      try {
        const { data: viewData, error: viewError } = await supabase.storage
          .from('papers')
          .createSignedUrl(paper.file_url, 4 * 60 * 60);
        if (viewError) throw viewError;

        if (!viewData?.signedUrl) {
          throw new Error('The paper file could not be prepared.');
        }
        if (cancelled) return;

        setViewerUrl(`https://docs.google.com/gview?url=${encodeURIComponent(viewData.signedUrl)}&embedded=true`);
      } catch (error) {
        console.error('Error preparing paper viewer:', error);
        if (!cancelled) {
          setViewerError('This paper could not be opened. Please try again later.');
          toast({
            title: 'Paper unavailable',
            description: 'The file could not be prepared for viewing.',
            variant: 'destructive',
          });
        }
      } finally {
        if (!cancelled) setIsPreparingViewer(false);
      }
    };

    void preparePaperUrls();
    return () => {
      cancelled = true;
    };
  }, [isOpen, paper?.file_url, toast]);

  useEffect(() => {
    if (!isOpen) return;

    const preventCaptureActions = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key === 'printscreen' || (event.ctrlKey && ['p', 's', 'u'].includes(key)) || (event.metaKey && ['p', 's'].includes(key))) {
        event.preventDefault();
      }
    };
    const preventContextMenu = (event: Event) => event.preventDefault();

    document.addEventListener('keydown', preventCaptureActions);
    document.addEventListener('dragstart', preventContextMenu);
    document.addEventListener('contextmenu', preventContextMenu);

    return () => {
      document.removeEventListener('keydown', preventCaptureActions);
      document.removeEventListener('dragstart', preventContextMenu);
      document.removeEventListener('contextmenu', preventContextMenu);
    };
  }, [isOpen]);

  if (!paper) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="w-[95vw] max-w-7xl h-[92vh] md:h-[90vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-4 md:px-6 py-3 md:py-4 border-b">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 pr-2">
              <DialogTitle className="text-base md:text-xl font-bold mb-1 break-words leading-snug">
                {paper.title}
              </DialogTitle>
              <p className="text-sm text-muted-foreground">
                {paper.course.code} - {paper.course.name}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close paper viewer">
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col">
          <div className="px-4 md:px-6 border-b overflow-x-auto">
            <TabsList className="h-auto">
              <TabsTrigger value="viewer" className="text-xs md:text-sm">View Paper</TabsTrigger>
              <TabsTrigger value="ai-help" className="text-xs md:text-sm">
                <MessageSquare className="h-4 w-4 mr-1 md:mr-2" />
                AI Help
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="viewer" className="flex-1 m-0 p-0">
            <div className="w-full h-full relative select-none" onContextMenu={(e) => e.preventDefault()}>
              {viewerUrl ? (
                <iframe
                  src={viewerUrl}
                  className="w-full h-full border-0 pointer-events-auto"
                  title={paper.title}
                  allow="fullscreen"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted-foreground">
                  {isPreparingViewer && <Loader2 className="h-6 w-6 animate-spin" />}
                  <p>{viewerError || 'Preparing paper preview…'}</p>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="ai-help" className="flex-1 m-0 p-0 overflow-hidden">
            <PaperAIChat paper={paper} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};

export default PaperViewer;
