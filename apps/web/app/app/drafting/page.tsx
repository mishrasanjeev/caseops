"use client";

import { FileSignature } from "lucide-react";

import { MatterHubList } from "@/components/app/MatterHubList";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { useCapability } from "@/lib/capabilities";
import { NEW_MATTER_LINK } from "@/lib/new-matter-link";

export default function DraftingHubPage() {
  const canCreateMatter = useCapability("matters:create");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Drafting"
        title="Drafting studio"
        description="Drafts live inside a matter so every version keeps its facts, authorities, and approvals. Pick the matter you want to draft on."
      />

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-base">
            Matters
          </CardTitle>
          <CardDescription>
            Most recently updated first. Search every matter you can see by code, title, client, or case number.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MatterHubList
            scope="drafting-hub"
            testIdPrefix="drafting-hub"
            hrefFor={(matter) => `/app/matters/${matter.id}/drafts`}
            emptyIcon={FileSignature}
            noMattersText={
              canCreateMatter
                ? "Every draft belongs to a matter, so create a matter to start drafting."
                : "There is no matter you can open yet. Ask a workspace admin to create one or add you to one."
            }
            noMattersAction={
              canCreateMatter ? (
                <Button href={NEW_MATTER_LINK} size="sm">
                  New matter
                </Button>
              ) : undefined
            }
          />
        </CardContent>
      </Card>
    </div>
  );
}
