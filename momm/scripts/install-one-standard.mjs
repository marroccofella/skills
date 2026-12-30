import {setupReviewerClis, standardReviewers} from './reviewer-install.mjs';

// Private Setup Center child. Both launchers use the same missing-only installer.
const agent = process.argv[2];
if (process.argv.length !== 3 || !standardReviewers.includes(agent)) throw Error('Expected one standard reviewer');
// Vendor output goes to stderr. Stdout carries only these worker-authored events and the final result.
const result = await setupReviewerClis({apply:true, onlyStandardReviewer:agent,
  onProgress:phase => process.stdout.write(JSON.stringify({event:'install.progress',phase})+'\n')});
process.stdout.write(JSON.stringify(result.reviewers[0]));
