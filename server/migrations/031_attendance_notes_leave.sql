-- Day notes made from an approved leave request (one per working day of it), so they go to
-- the Face ID system like HR's own notes and are taken back when the request is undone.
ALTER TABLE attendance_notes ADD COLUMN leave_request_id integer REFERENCES leave_requests(id) ON DELETE CASCADE;
CREATE INDEX attendance_notes_leave ON attendance_notes(leave_request_id) WHERE leave_request_id IS NOT NULL;
