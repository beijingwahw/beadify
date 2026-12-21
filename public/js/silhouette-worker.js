/* Dedicated opt-in worker. It never delays the main conversion queue and
   can be terminated outright when leaving the review without a change. */
import {proposeSilhouetteReview} from './silhouette-review.js';

self.onmessage=e=>{
  try{
    const answer=proposeSilhouetteReview(e.data);
    self.postMessage(answer,answer.grid?[answer.grid.buffer]:[]);
  }catch(err){
    self.postMessage({reason:'analysis-error',message:String(err?.message||err)});
  }
};
