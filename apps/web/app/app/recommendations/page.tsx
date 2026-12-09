"use client";

import { Sparkles } from "lucide-react";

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

export default function RecommendationsHubPage() {
  const canCreateMatter = useCapability("matters:create");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Recommendations"
        title="Recommendations"
        description="Authority and forum recommendations live inside a matter so the reasoning can be anchored to matter facts. Pick a matter to generate or review decisions."
      />

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-base">
            Matters
          </CardTitle>
          <CardDescription>
            Most recently updated first. Open a matter to run a recommendation or record a decision.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MatterHubList
            scope="recommendations-hub"
            testIdPrefix="recommendations-hub"
            hrefFor={(matter) => `/app/matters/${matter.id}/recommendations`}
            emptyIcon={Sparkles}
            noMattersText={
              canCreateMatter
                ? "Create a matter to start generating recommendations."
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
