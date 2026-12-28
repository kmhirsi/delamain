export const answerPath = (action) => (action.ask ? '/pet/answer' : action.parent === undefined ? '/action' : '/orch');
