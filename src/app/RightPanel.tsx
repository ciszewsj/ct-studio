import { useEffect, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CasePanel } from '@/features/cases/CasePanel';
import { useCaseStore } from '@/features/cases/store';
import { HistoryPanel } from '@/features/history/HistoryPanel';
import { SegmentationPanel } from '@/features/segmentation/SegmentationPanel';
import { DisplayPanel } from '@/features/viewer/DisplayPanel';
import { useViewerStore } from '@/stores/viewer';

/** Only implemented tabs are shown (HU Mapping, Measurements and Statistics arrive in later stages). */
export function RightPanel() {
  const [tab, setTab] = useState('display');
  const tool = useViewerStore((s) => s.activeTool);
  const caseMode = useCaseStore((s) => s.dataset !== null);
  useEffect(() => {
    if (tool === 'brush' || tool === 'eraser') setTab((t) => (t === 'case' ? t : 'segmentation'));
  }, [tool]);
  useEffect(() => {
    setTab(caseMode ? 'case' : (t) => (t === 'case' ? 'display' : t));
  }, [caseMode]);
  return (
    <aside className="flex h-full flex-col bg-card/60" data-testid="right-panel">
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="shrink-0 px-2">
          {caseMode ? <TabsTrigger value="case">Case</TabsTrigger> : null}
          <TabsTrigger value="display">Display</TabsTrigger>
          <TabsTrigger value="segmentation">Segmentation</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        {caseMode ? (
          <TabsContent value="case" className="min-h-0 flex-1 overflow-y-auto">
            <CasePanel />
          </TabsContent>
        ) : null}
        <TabsContent value="display" className="min-h-0 flex-1 overflow-y-auto">
          <DisplayPanel />
        </TabsContent>
        <TabsContent value="segmentation" className="min-h-0 flex-1 overflow-y-auto">
          <SegmentationPanel />
        </TabsContent>
        <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto">
          <HistoryPanel />
        </TabsContent>
      </Tabs>
    </aside>
  );
}
