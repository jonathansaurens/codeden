import { useNavigate } from "@tanstack/react-router";
import { Brain } from "lucide-react";
import { MemoryView } from "@/components/memory/memory-view";
import { useProject } from "@/lib/queries";
import { PageHeader } from "./page-header";

/**
 * A project's memory (§12.4): the instruction files its agents read, from the global ones in
 * the home folder to the project's own and its subfolders', edited in place. Without a project
 * (`/memory`), the global files only. `file` is the open file's key, kept in the URL.
 */
export function MemoryPage({ projectId, file }: { projectId: string | null; file?: string }) {
  const navigate = useNavigate();
  const project = useProject(projectId);
  const select = (key: string) =>
    void (projectId
      ? navigate({
          to: "/projects/$projectId/memory",
          params: { projectId },
          search: { file: key },
          replace: true,
        })
      : navigate({ to: "/memory", search: { file: key }, replace: true }));

  return (
    <>
      <PageHeader
        icon={<Brain />}
        title="Memory"
        meta={
          project
            ? `${project.name} · what agents read, from your global files to this project's folders`
            : "Global files: what agents read in every project"
        }
      />
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-4 pb-6 sm:px-6">
        <MemoryView
          projectId={projectId}
          projectName={project?.name}
          selected={file}
          onSelect={select}
        />
      </div>
    </>
  );
}
