// @ts-nocheck
import {call, tell} from './host';

export default {setString: text => tell('copy', {text}), getString: () => call('paste')};
