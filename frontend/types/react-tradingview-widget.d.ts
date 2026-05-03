declare module "react-tradingview-widget" {
  import { Component } from "react";
  interface TradingViewWidgetProps {
    autosize?: boolean;
    symbol?: string;
    theme?: "Light" | "Dark";
    interval?: string;
    style?: string;
  }
  export default class TradingViewWidget extends Component<TradingViewWidgetProps> {}
}
