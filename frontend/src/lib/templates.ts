export interface DocTemplate {
  id: string;
  category: string;
  label: string;
  description: string;
  html: string;
}

export const DOC_TEMPLATES: DocTemplate[] = [
  {
    id: "meeting",
    category: "Meeting Notes",
    label: "Meeting Notes",
    description: "Date, attendees, agenda, and action items",
    html: `<h2>Meeting Notes</h2><p><strong>Date:</strong> ${new Date().toLocaleDateString()}</p><p><strong>Attendees:</strong> @team</p><h3>Agenda</h3><ul><li>Review current sprint progress</li><li>Discuss blockers and next steps</li></ul><h3>Action Items</h3><div class="crdt-checklist"><label><input type="checkbox" /> <span>Follow up with engineering on API specs</span></label></div><div class="crdt-checklist"><label><input type="checkbox" /> <span>Share summary notes with stakeholders</span></label></div>`,
  },
  {
    id: "research",
    category: "Research",
    label: "Research Brief",
    description: "Abstract, methodology, findings, and sources",
    html: `<h2>Abstract</h2><p>Summarize the core research question, hypothesis, and primary conclusions here.</p><h2>Methodology</h2><p>Describe the approach, datasets, or experiments evaluated.</p><h2>Key Findings</h2><ul><li>Observation 1</li><li>Observation 2</li></ul><h2>Sources</h2><ul><li>Author / Publication (Year)</li></ul>`,
  },
  {
    id: "product",
    category: "Product",
    label: "Product Spec",
    description: "Overview, goals, milestones, and open questions",
    html: `<h2>Overview</h2><p>Define the user problem and proposed solution.</p><h2>Goals</h2><ul><li>Primary success metric</li><li>User experience improvement</li></ul><h2>Milestones</h2><table><thead><tr><th>Phase</th><th>Scope</th><th>Status</th></tr></thead><tbody><tr><td>Phase 1</td><td>Core implementation</td><td>In Progress</td></tr><tr><td>Phase 2</td><td>Polish &amp; QA</td><td>Planned</td></tr></tbody></table>`,
  },
  {
    id: "college",
    category: "College",
    label: "Lecture Notes",
    description: "Course, topic summary, key concepts, and review",
    html: `<h2>Lecture Summary</h2><p><strong>Course:</strong> CS / Humanities</p><h3>Key Concepts</h3><ul><li>Concept 1 — definition and example</li><li>Concept 2 — real-world application</li></ul><blockquote>Important takeaway or quote from the lecture.</blockquote>`,
  },
  {
    id: "drama",
    category: "Drama & Creative",
    label: "Story / Script",
    description: "Characters, setting, and opening scene",
    html: `<h2>Characters</h2><ul><li><strong>Protagonist</strong> — motivations and arc</li><li><strong>Supporting</strong> — key relationship</li></ul><h2>Act I — Scene 1</h2><blockquote>Setting the mood and opening dialogue.</blockquote><p>Begin your scene here...</p>`,
  },
];
