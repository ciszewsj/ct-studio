import { Brain, Database, FolderOpen, FolderTree, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { CaseList } from '@/features/cases/CaseList';
import { useCaseStore } from '@/features/cases/store';
import { SegmentationList } from '@/features/segmentation/SegmentationList';
import { useStudyStore } from '@/stores/studies';
import { Section, StudyList, VolumeList } from '@/features/study-browser/StudyBrowser';

export function LeftPanel({ onOpenFolder, onImportSegmentation, onExport }: { onOpenFolder: () => void; onImportSegmentation: () => void; onExport: (segId: string) => void }) {
  const caseMode = useCaseStore((s) => s.dataset !== null);
  // in case mode only the case list matters; other images still show up when some are open
  const otherVolumes = useStudyStore((s) => s.volumes.length > 1);
  const hasStudies = useStudyStore((s) => s.studies.length > 0);
  return (
    <aside className="flex h-full flex-col overflow-y-auto bg-card/60" data-testid="left-panel">
      {caseMode ? (
        <Section title="Cases" icon={<FolderTree className="size-3.5" />} testId="cases-section">
          <CaseList />
        </Section>
      ) : null}
      {!caseMode || hasStudies ? (
      <Section
        title="Studies"
        icon={<FolderOpen className="size-3.5" />}
        testId="studies-section"
        actions={
          <Tip content="Open DICOM folder">
            <Button size="icon-xs" variant="ghost" aria-label="Open DICOM folder" onClick={onOpenFolder}>
              <FolderOpen />
            </Button>
          </Tip>
        }
      >
        <StudyList />
      </Section>
      ) : null}
      {!caseMode || otherVolumes ? (
        <Section title="Volumes" icon={<Database className="size-3.5" />} testId="volumes-section">
          <VolumeList />
        </Section>
      ) : null}
      <Section title="Segmentations" icon={<Layers className="size-3.5" />} testId="segmentations-section">
        <SegmentationList onImport={onImportSegmentation} onExport={onExport} />
      </Section>
      <div className="mt-auto flex items-center gap-1.5 px-3 py-2 text-[10px] text-muted-foreground">
        <Brain className="size-3" /> Research use only — not for clinical diagnosis.
      </div>
    </aside>
  );
}
