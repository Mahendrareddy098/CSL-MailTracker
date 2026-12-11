'use client';

import { useDashboard } from '@/hooks/use-dashboard';
import { EmailList } from '@/components/email-list';
import { EmailDetail } from '@/components/email-detail';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import type { Email } from '@/lib/types';

export function EmailsPage({
  emails,
  initialSelectedEmailId = null,
}: {
  emails: Email[];
  initialSelectedEmailId?: string | null;
}) {
  const {
    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    sortKey,
    sortDir,
    toggleSort,
    sortedEmails,
    selectedEmailId,
    setSelectedEmailId,
    selectedEmail,
    getIpGroups,
  } = useDashboard(emails, initialSelectedEmailId);

  return (
    <>
      <PageHeader title="Emails" />
      <main className="p-6">
        <EmailList
          emails={sortedEmails}
          search={search}
          onSearchChange={setSearch}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          sortKey={sortKey}
          sortDir={sortDir}
          onToggleSort={toggleSort}
          selectedEmailId={selectedEmailId}
          onSelectEmail={setSelectedEmailId}
        />

        <Dialog
          open={Boolean(selectedEmail)}
          onOpenChange={(open) => {
            if (!open) setSelectedEmailId(null);
          }}
        >
          <DialogContent>
            {selectedEmail && (
              <>
                <DialogTitle className="sr-only">{selectedEmail.subject}</DialogTitle>
                <EmailDetail
                  email={selectedEmail}
                  ipGroups={getIpGroups(selectedEmail)}
                  onClose={() => setSelectedEmailId(null)}
                  inDialog
                />
              </>
            )}
          </DialogContent>
        </Dialog>
      </main>
    </>
  );
}
