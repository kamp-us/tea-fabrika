import { graphql } from "relay-runtime";

export const land = graphql`
  query LandQuery($number: Int!) {
    ticket(number: $number) {
      title
      revision
      ...Review_ticket
    }
  }
`;
